"""Home Assistant adapter. All management actions use the admin guard."""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from datetime import datetime
import logging
from pathlib import Path

# 2026.12 moved schema validation to probatio. Older releases use voluptuous.
try:
    import probatio as vol
except ImportError:
    import voluptuous as vol

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import EVENT_HOMEASSISTANT_STOP, STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import Context, HomeAssistant, ServiceCall, SupportsResponse
from homeassistant.exceptions import ConfigEntryNotReady, HomeAssistantError
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.event import async_track_point_in_utc_time
from homeassistant.helpers.service import async_register_admin_service

from .manager import MAX_DURATION, Timer, TimerError, TimerManager, validate_entity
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


START = vol.Schema({ENTITY: entity, vol.Required("action"): vol.In(["turn_on", "turn_off"]),
                    DURATION: duration, vol.Optional("replace", default=False): bool})
CANCEL = vol.Schema({ENTITY: entity})
EXTEND = vol.Schema({ENTITY: entity, DURATION: duration})
LIST = vol.Schema({})


class HomeAssistantScheduler:
    def __init__(self, hass: HomeAssistant):
        self.hass = hass

    def schedule(self, deadline: datetime, action: Callable[[], Awaitable[None]]) -> Callable[[], None]:
        async def on_deadline(_now: datetime) -> None:
            await action()

        return async_track_point_in_utc_time(self.hass, on_deadline, deadline)


def registry_path(hass: HomeAssistant, entry: ConfigEntry) -> Path:
    return Path(hass.config.path(f"device_timer.{entry.entry_id}.json"))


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
    manager = TimerManager(storage, HomeAssistantScheduler(hass),
                           lambda timer: dispatch(hass, timer),
                           lambda event, timer, reason: publish(hass, event, timer, reason))
    try:
        await manager.open()
    except (OSError, TimerError) as exc:
        raise ConfigEntryNotReady("Cannot load the timer registry; inspect the config volume") from exc
    hass.data[DOMAIN] = manager

    async def on_stop(_event) -> None:
        await manager.close()

    entry.async_on_unload(hass.bus.async_listen_once(EVENT_HOMEASSISTANT_STOP, on_stop))
    return True


async def unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    manager = hass.data.get(DOMAIN)
    if manager is not None:
        await manager.close()
        hass.data.pop(DOMAIN, None)
    return True


def register_services(hass: HomeAssistant) -> None:
    def get_manager() -> TimerManager:
        if DOMAIN not in hass.data:
            raise HomeAssistantError("Configure the Device Timer integration first")
        return hass.data[DOMAIN]

    async def start(call: ServiceCall) -> None:
        try:
            data = call.data
            registry_id = check_target(hass, data["entity_id"])
            await get_manager().start(data["entity_id"], data["action"], data["duration_seconds"],
                                      replace_existing=data["replace"], user_id=call.context.user_id,
                                      registry_id=registry_id)
        except (OSError, TimerError) as exc:
            raise HomeAssistantError(str(exc)) from exc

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

    async def list_timers(_call: ServiceCall) -> dict:
        try:
            return {"timers": [timer.public() for timer in await get_manager().list()]}
        except TimerError as exc:
            raise HomeAssistantError(str(exc)) from exc

    for name, handler, schema in (("start", start, START), ("cancel", cancel, CANCEL), ("extend", extend, EXTEND)):
        async_register_admin_service(hass, DOMAIN, name, handler, schema)
    async_register_admin_service(hass, DOMAIN, "list", list_timers, LIST, supports_response=SupportsResponse.ONLY)
