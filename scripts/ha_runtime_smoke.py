"""Install and exercise the packaged integration in an isolated HA runtime.

Run two separate processes with the same test config volume: prepare, then restore.
Only synthetic switch states and fake switch service handlers are used.
"""
from __future__ import annotations

import argparse
import asyncio
from importlib.metadata import version
from datetime import UTC, datetime, timedelta
import json
import logging
from pathlib import Path
import sys

from aiohttp import ClientSession, ClientTimeout
from homeassistant import bootstrap, loader
from homeassistant.auth.const import GROUP_ID_ADMIN, GROUP_ID_USER
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import Context, HomeAssistant, callback
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.exceptions import Unauthorized

DOMAIN = "device_timer"
EVENT = "device_timer_event"
SERVER_PORT = 8123


async def call(hass, action, data=None, *, context=None, response=False):
    return await hass.services.async_call(DOMAIN, action, data or {}, blocking=True, context=context, return_response=response)


async def timers(hass):
    return (await call(hass, "list", response=True))["timers"]


async def assert_static_card(config: Path):
    expected = (config / "custom_components/device_timer/www/device-timer-card.js").read_bytes()
    async with ClientSession(timeout=ClientTimeout(total=10)) as session:
        async with session.get(f"http://127.0.0.1:{SERVER_PORT}/device_timer/device-timer-card.js") as response:
            assert response.status == 200, f"Card route returned {response.status}"
            assert await response.read() == expected, "Served card differs from the packaged asset"


async def boot(config: Path):
    # -I excludes the repository from sys.path. Load only the extracted package.
    sys.path.insert(0, str(config))
    hass = HomeAssistant(str(config))
    loader.async_setup(hass)
    hass.config.skip_pip = True  # The official HA image contains its dependencies.
    events = []

    @callback
    def record(event):
        events.append(dict(event.data))

    hass.bus.async_listen(EVENT, record)
    try:
        initialized = await bootstrap.async_from_config_dict({
            "homeassistant": {"name": "Device Timer CI", "latitude": 0, "longitude": 0,
                              "elevation": 0, "time_zone": "UTC", "unit_system": "metric",
                              "country": "US", "currency": "USD"},
            "http": {"server_host": "127.0.0.1", "server_port": SERVER_PORT},
        }, hass)
        assert initialized is hass, "Home Assistant bootstrap failed"
        await hass.async_start()
        await hass.async_block_till_done()
    except BaseException:
        await hass.async_stop(force=True)
        raise
    return hass, events


def synthetic_switches(hass):
    calls = []
    dispatched = asyncio.Event()
    for suffix in ("dispatch", "future", "missed", "cancelled"):
        hass.states.async_set(f"switch.{suffix}", "on")

    async def apply(call):
        entity = call.data["entity_id"]
        assert entity in {"switch.dispatch", "switch.future", "switch.missed", "switch.cancelled"}
        calls.append((entity, call.service, call.context.user_id))
        hass.states.async_set(entity, "off" if call.service == "turn_off" else "on")
        dispatched.set()

    hass.services.async_register("switch", "turn_off", apply)
    hass.services.async_register("switch", "turn_on", apply)
    return calls, dispatched


async def prepare(hass, events, config: Path):
    # Config-flow creation after the HTTP server starts exercises dynamic resource registration.
    created = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    assert created["type"] == FlowResultType.CREATE_ENTRY, created
    entry = created["result"]
    await hass.async_block_till_done()
    duplicate = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    assert duplicate["type"] == FlowResultType.ABORT, duplicate
    assert hass.config_entries.async_entries(DOMAIN) == [entry]
    assert entry.state is ConfigEntryState.LOADED, entry.state
    await assert_static_card(config)
    admin = await hass.auth.async_create_user("CI admin", group_ids=[GROUP_ID_ADMIN])
    normal = await hass.auth.async_create_user("CI non-admin", group_ids=[GROUP_ID_USER])
    assert admin.is_admin and not normal.is_admin
    try:
        await call(hass, "list", context=Context(user_id=normal.id), response=True)
    except Unauthorized:
        pass
    else:
        raise AssertionError("Non-admin was allowed to list timers")
    calls, dispatched = synthetic_switches(hass)
    # Real HA UTC scheduler, no direct calls into the timer manager.
    await call(hass, "start", {"entity_id": "switch.dispatch", "action": "turn_off", "duration_seconds": 1}, context=Context(user_id=admin.id))
    await asyncio.wait_for(dispatched.wait(), timeout=15)
    await hass.async_block_till_done()
    assert calls == [("switch.dispatch", "turn_off", admin.id)], calls
    assert hass.states.get("switch.dispatch").state == "off"
    assert await timers(hass) == []
    assert any(e["event"] == "completed" and e["entity_id"] == "switch.dispatch" for e in events)
    # Exercise the mutation services and explicit replacement.
    await call(hass, "start", {"entity_id": "switch.future", "action": "turn_off", "duration_seconds": 300})
    await call(hass, "extend", {"entity_id": "switch.future", "duration_seconds": 15})
    await call(hass, "start", {"entity_id": "switch.future", "action": "turn_off", "duration_seconds": 300, "replace": True})
    await call(hass, "start", {"entity_id": "switch.cancelled", "action": "turn_off", "duration_seconds": 60})
    await call(hass, "cancel", {"entity_id": "switch.cancelled"})
    history = (await call(hass, "history", response=True))["entries"]
    assert {item["event"] for item in history} >= {"completed", "cancelled"}
    # Absolute and batch services, with a paused timer that survives cold restart.
    await call(hass, "start_many", {"entity_ids": ["switch.future", "switch.cancelled"],
                                    "action": "turn_off", "execute_at": (datetime.now(UTC) + timedelta(minutes=5)).isoformat(),
                                    "replace": True})
    await call(hass, "pause", {"entity_id": "switch.cancelled"})
    # Reload config entry, then save one future, one paused and one missed timer.
    snapshot = await timers(hass)
    assert len(snapshot) == 2
    assert await hass.config_entries.async_reload(entry.entry_id)
    assert await timers(hass) == snapshot
    await call(hass, "start", {"entity_id": "switch.missed", "action": "turn_on", "duration_seconds": 20})
    snapshot = await timers(hass)
    assert len(snapshot) == 3
    (config.parent / "expected.json").write_text(json.dumps(snapshot))
    assert await hass.config_entries.async_unload(entry.entry_id)
    print("Prepare passed: install, card route, permissions, dispatch, mutations and reload", flush=True)


async def restore(hass, events, config: Path):
    expected = json.loads((config.parent / "expected.json").read_text())
    entries = hass.config_entries.async_entries(DOMAIN)
    assert len(entries) == 1 and entries[0].state is ConfigEntryState.LOADED, entries
    await assert_static_card(config)
    calls, _ = synthetic_switches(hass)
    actual = await timers(hass)
    assert actual == [item for item in expected if item["entity_id"] != "switch.missed"], actual
    assert any(e["event"] == "skipped" and e["entity_id"] == "switch.missed" and e["reason"] == "missed_deadline" for e in events), events
    assert calls == [], calls
    assert next(t for t in actual if t["entity_id"] == "switch.cancelled")["paused_seconds"] > 0
    history = (await call(hass, "history", response=True))["entries"]
    assert {item["event"] for item in history} >= {"completed", "cancelled", "skipped"}
    await call(hass, "resume", {"entity_id": "switch.cancelled"})
    await call(hass, "cancel", {"entity_id": "switch.cancelled"})
    await call(hass, "cancel", {"entity_id": "switch.future"})
    assert await timers(hass) == []
    registry = config / f"device_timer.{entries[0].entry_id}.json"
    history_file = config / f"device_timer_history.{entries[0].entry_id}.json"
    assert registry.is_file() and history_file.is_file()
    await hass.config_entries.async_remove(entries[0].entry_id)
    assert not registry.exists() and not history_file.exists(), "Removing integration did not delete its data"
    print("Restore passed: cold restart, missed deadline, remaining timer and uninstall", flush=True)


async def main(config: Path, expected_version: str, phase: str):
    assert version("homeassistant") == expected_version, "Unexpected HA version"
    assert (config / "custom_components/device_timer/manifest.json").is_file()
    hass, events = await boot(config)
    try:
        await (prepare if phase == "prepare" else restore)(hass, events, config)
    finally:
        await hass.async_stop(force=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("config", type=Path)
    parser.add_argument("ha_version")
    parser.add_argument("phase", choices=("prepare", "restore"))
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO)
    asyncio.run(main(args.config.resolve(), args.ha_version, args.phase))
