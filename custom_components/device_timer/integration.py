"""Home Assistant adapter. All management actions use the admin guard."""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from datetime import datetime
from dataclasses import dataclass
import logging
from pathlib import Path

# 2026.12 moved schema validation to probatio. Older releases use voluptuous.
try:
    import probatio as vol
except ImportError:
    import voluptuous as vol

from homeassistant.components import persistent_notification
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import EVENT_HOMEASSISTANT_STOP, STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import Context, HomeAssistant, ServiceCall, SupportsResponse
from homeassistant.exceptions import ConfigEntryNotReady, HomeAssistantError
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.event import async_track_point_in_utc_time
from homeassistant.helpers.service import async_register_admin_service

from .manager import MAX_DURATION, MAX_TIMERS, Timer, TimerError, TimerManager, validate_entity
from .history import HistoryStore, TERMINAL_EVENTS
from .storage import JsonStorage

DOMAIN = "device_timer"
EVENT = "device_timer_event"
_LOGGER = logging.getLogger(__name__)
ENTITY = vol.Required("entity_id")
DURATION = vol.Required("duration_seconds")


def duration(seconds):
    if type(seconds) is not int or not 1 <= seconds <= MAX_DURATION:
        raise vol.Invalid(f"duration_seconds must be an integer from 1 to {MAX_DURATION}")
    return seconds


def entity(value):
    try:
        validate_entity(value)
    except TimerError as exc:
        raise vol.Invalid(str(exc)) from exc
    return value


def absolute_time(value):
    if not isinstance(value, str):
        raise vol.Invalid("execute_at must be an ISO-8601 timestamp with timezone")
    try:
        value = datetime.fromisoformat(value)
        if value.utcoffset() is None:
            raise ValueError("Missing offset")
        return value
    except ValueError as exc:
        raise vol.Invalid("execute_at must be an ISO-8601 timestamp with timezone") from exc


def entities(value):
    if not isinstance(value, list) or not 1 <= len(value) <= MAX_TIMERS:
        raise vol.Invalid("Select between 1 and 100 distinct entities")
    result = [entity(item) for item in value]
    if len(set(result)) != len(result):
        raise vol.Invalid("Duplicate entity IDs")
    return result


START_FIELDS = {
    vol.Required("action"): vol.In(["turn_on", "turn_off"]),
    vol.Optional("duration_seconds"): duration,
    vol.Optional("execute_at"): absolute_time,
    vol.Optional("replace", default=False): bool,
    vol.Optional("notify", default=False): bool,
}
START = vol.Schema({ENTITY: entity, **START_FIELDS})
START_MANY = vol.Schema({vol.Required("entity_ids"): entities, **START_FIELDS})
CANCEL = vol.Schema({ENTITY: entity})
EXTEND = vol.Schema({ENTITY: entity, DURATION: duration})
LIST = vol.Schema({})


@dataclass
class Runtime:
    manager: TimerManager
    history: HistoryStore


class HomeAssistantScheduler:
    def __init__(self, hass: HomeAssistant):
        self.hass = hass

    def schedule(self, deadline: datetime, action: Callable[[], Awaitable[None]]) -> Callable[[], None]:
        async def on_deadline(_now: datetime) -> None:
            await action()

        return async_track_point_in_utc_time(self.hass, on_deadline, deadline)


def registry_path(hass: HomeAssistant, entry: ConfigEntry) -> Path:
    return Path(hass.config.path(f"device_timer.{entry.entry_id}.json"))


def history_path(hass: HomeAssistant, entry: ConfigEntry) -> Path:
    return Path(hass.config.path(f"device_timer_history.{entry.entry_id}.json"))


def check_target(hass: HomeAssistant, entity_id: str) -> str | None:
    validate_entity(entity_id)
    state = hass.states.get(entity_id)
    if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
        raise HomeAssistantError("Timer target does not exist or is unavailable")
    registered = er.async_get(hass).async_get(entity_id)
    if registered is not None and registered.disabled_by is not None:
        raise HomeAssistantError("Timer target is disabled")
    return registered.id if registered else None


async def dispatch(hass: HomeAssistant, timer: Timer) -> None:
    if not hass.is_running:
        raise HomeAssistantError("Home Assistant is not running")
    if timer.user_id is not None:
        user = await hass.auth.async_get_user(timer.user_id)
        if user is None or not user.is_active or not user.is_admin:
            raise HomeAssistantError("Timer creator no longer has administrator access")
    if check_target(hass, timer.entity_id) != timer.registry_id:
        raise HomeAssistantError("Timer target identity changed")
    # A bounded blocking service call reports HA acceptance, not physical confirmation.
    async with asyncio.timeout(30):
        await hass.services.async_call(timer.entity_id.split(".", 1)[0], timer.action,
                                       {"entity_id": timer.entity_id}, blocking=True,
                                       context=Context(user_id=timer.user_id))


def publish(hass: HomeAssistant, event: str, timer: Timer, reason: str | None) -> None:
    data = {**timer.public(), "event": event}
    if reason is not None:
        data["reason"] = reason
    if event in ("failed", "skipped"):
        _LOGGER.warning("Timer %s for %s: %s", event, timer.entity_id, reason)
    hass.bus.async_fire(EVENT, data)


async def setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    if DOMAIN in hass.data:
        raise ConfigEntryNotReady("Device Timer supports one active config entry")
    storage = JsonStorage(registry_path(hass, entry), hass.async_add_executor_job)
    history = HistoryStore(history_path(hass, entry), hass.async_add_executor_job)

    async def observe(event: str, timer: Timer, reason: str | None) -> None:
        if event not in TERMINAL_EVENTS:
            return
        try:
            await history.record(event, timer, reason)
        except (OSError, TimerError):
            _LOGGER.exception("Cannot record timer history")
        if timer.notify and event in ("completed", "failed", "skipped"):
            # Local HA notification, never an arbitrary service or a remote target.
            detail = f"{timer.entity_id}: {timer.action} — {event}"
            if reason:
                detail += f" ({reason})"
            elif event == "completed":
                detail += " (Home Assistant accepted the service call; physical state is not confirmed.)"
            persistent_notification.async_create(
                hass, detail, title="Device Timer",
                notification_id=f"device_timer_{timer.entity_id.replace('.', '_')}",
            )

    manager = TimerManager(storage, HomeAssistantScheduler(hass),
                           lambda timer: dispatch(hass, timer),
                           lambda event, timer, reason: publish(hass, event, timer, reason),
                           observe=observe)
    try:
        await manager.open()
    except (OSError, TimerError) as exc:
        raise ConfigEntryNotReady("Cannot load the timer registry; inspect the config volume") from exc
    hass.data[DOMAIN] = Runtime(manager, history)

    async def on_stop(_event) -> None:
        await manager.close()

    entry.async_on_unload(hass.bus.async_listen_once(EVENT_HOMEASSISTANT_STOP, on_stop))
    return True


async def unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    runtime = hass.data.get(DOMAIN)
    if runtime is not None:
        await runtime.manager.close()
        hass.data.pop(DOMAIN, None)
    return True


def register_services(hass: HomeAssistant) -> None:
    def get_runtime() -> Runtime:
        if DOMAIN not in hass.data:
            raise HomeAssistantError("Configure the Device Timer integration first")
        return hass.data[DOMAIN]

    def get_manager() -> TimerManager:
        return get_runtime().manager

    async def start_targets(call: ServiceCall, ids: list[str]) -> None:
        try:
            data = call.data
            targets = {entity_id: check_target(hass, entity_id) for entity_id in ids}
            await get_manager().start_many(targets, data["action"], data.get("duration_seconds"),
                                           execute_at=data.get("execute_at"),
                                           replace_existing=data["replace"], user_id=call.context.user_id,
                                           notify=data["notify"])
        except (OSError, TimerError) as exc:
            raise HomeAssistantError(str(exc)) from exc

    async def start(call: ServiceCall) -> None:
        await start_targets(call, [call.data["entity_id"]])

    async def start_many(call: ServiceCall) -> None:
        await start_targets(call, call.data["entity_ids"])

    async def cancel(call: ServiceCall) -> None:
        try:
            await get_manager().cancel(call.data["entity_id"])
        except (OSError, TimerError) as exc:
            raise HomeAssistantError(str(exc)) from exc

    async def extend(call: ServiceCall) -> None:
        try:
            await get_manager().extend(call.data["entity_id"], call.data["duration_seconds"])
        except (OSError, TimerError) as exc:
            raise HomeAssistantError(str(exc)) from exc

    async def pause(call: ServiceCall) -> None:
        try:
            await get_manager().pause(call.data["entity_id"])
        except (OSError, TimerError) as exc:
            raise HomeAssistantError(str(exc)) from exc

    async def resume(call: ServiceCall) -> None:
        try:
            await get_manager().resume(call.data["entity_id"])
        except (OSError, TimerError) as exc:
            raise HomeAssistantError(str(exc)) from exc

    async def list_history(_call: ServiceCall) -> dict:
        try:
            return {"entries": await get_runtime().history.list()}
        except (OSError, TimerError) as exc:
            raise HomeAssistantError(str(exc)) from exc

    async def list_timers(_call: ServiceCall) -> dict:
        try:
            return {"timers": [timer.public() for timer in await get_manager().list()]}
        except TimerError as exc:
            raise HomeAssistantError(str(exc)) from exc

    for name, handler, schema in (
        ("start", start, START), ("start_many", start_many, START_MANY),
        ("cancel", cancel, CANCEL), ("extend", extend, EXTEND),
        ("pause", pause, CANCEL), ("resume", resume, CANCEL),
    ):
        async_register_admin_service(hass, DOMAIN, name, handler, schema)
    async_register_admin_service(hass, DOMAIN, "list", list_timers, LIST, supports_response=SupportsResponse.ONLY)
    async_register_admin_service(hass, DOMAIN, "history", list_history, LIST, supports_response=SupportsResponse.ONLY)
