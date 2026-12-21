"""Exercise the config entry and real HA service registration."""
import asyncio

import pytest
import pytest_asyncio
from homeassistant.core import Context, HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.config_entries import ConfigEntryState
from homeassistant.exceptions import HomeAssistantError, Unauthorized
from pytest_homeassistant_custom_component.common import MockConfigEntry

DOMAIN = "device_timer"


@pytest_asyncio.fixture
async def configured(hass: HomeAssistant):
    entry = MockConfigEntry(domain=DOMAIN, title="Device Timer", data={})
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    yield entry
    await hass.config_entries.async_unload(entry.entry_id)


@pytest.mark.asyncio
async def test_services_and_reload(hass: HomeAssistant, configured):
    hass.states.async_set("switch.test_socket", "on")
    await hass.services.async_call(DOMAIN, "start", {"entity_id": "switch.test_socket", "action": "turn_off", "duration_seconds": 120}, blocking=True)
    response = await hass.services.async_call(DOMAIN, "list", {}, blocking=True, return_response=True)
    assert len(response["timers"]) == 1
    assert response["timers"][0]["entity_id"] == "switch.test_socket"
    assert "user_id" not in response["timers"][0]
    assert await hass.config_entries.async_reload(configured.entry_id)
    response2 = await hass.services.async_call(DOMAIN, "list", {}, blocking=True, return_response=True)
    assert response2 == response
    await hass.services.async_call(DOMAIN, "cancel", {"entity_id": "switch.test_socket"}, blocking=True)
    assert (await hass.services.async_call(DOMAIN, "list", {}, blocking=True, return_response=True))["timers"] == []


@pytest.mark.asyncio
async def test_non_admin_cannot_manage(hass: HomeAssistant, configured, hass_admin_user):
    user = await hass.auth.async_create_user("Non-admin")
    assert not user.is_admin
    with pytest.raises(Unauthorized):
        await hass.services.async_call(DOMAIN, "list", {}, blocking=True, return_response=True, context=Context(user_id=user.id))
    hass.states.async_set("switch.test_socket", "on")
    with pytest.raises(Unauthorized):
        await hass.services.async_call(DOMAIN, "start", {"entity_id": "switch.test_socket", "action": "turn_off", "duration_seconds": 10}, blocking=True, context=Context(user_id=user.id))


@pytest.mark.asyncio
async def test_missing_target(hass: HomeAssistant, configured):
    with pytest.raises(HomeAssistantError):
        await hass.services.async_call(DOMAIN, "start", {"entity_id": "switch.missing", "action": "turn_off", "duration_seconds": 10}, blocking=True)


@pytest.mark.asyncio
async def test_dispatch_target_and_action(hass: HomeAssistant, configured):
    from custom_components.device_timer.integration import dispatch
    from custom_components.device_timer.manager import Timer
    from datetime import UTC, datetime
    from uuid import uuid4

    hass.states.async_set("switch.test_socket", "on")
    called = asyncio.Event()

    async def turn_off(call):
        assert call.data["entity_id"] == "switch.test_socket"
        called.set()

    hass.services.async_register("switch", "turn_off", turn_off)
    if not hass.is_running:
        await hass.async_start()
    await dispatch(hass, Timer(str(uuid4()), "switch.test_socket", "turn_off", datetime.now(UTC)))
    assert called.is_set()


@pytest.mark.asyncio
async def test_zero_input_config_flow(hass: HomeAssistant):
    result = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    assert result["type"] == FlowResultType.CREATE_ENTRY
    entry = result["result"]
    await hass.async_block_till_done()
    assert entry.data == {}
    assert entry.state is ConfigEntryState.LOADED
    duplicate = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    assert duplicate["type"] == FlowResultType.ABORT
    assert hass.config_entries.async_entries(DOMAIN) == [entry]
    await hass.config_entries.async_unload(entry.entry_id)
