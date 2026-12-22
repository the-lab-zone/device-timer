"""Device Timer integration entry points."""

from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from homeassistant.config_entries import ConfigEntry
    from homeassistant.core import HomeAssistant
    from homeassistant.helpers.typing import ConfigType


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    from pathlib import Path
    from homeassistant.components.http import StaticPathConfig
    from .integration import register_services

    await hass.http.async_register_static_paths([
        StaticPathConfig("/device_timer/device-timer-card.js", str(Path(__file__).parent / "www" / "device-timer-card.js"), cache_headers=False),
    ])
    register_services(hass)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    from .integration import setup_entry

    return await setup_entry(hass, entry)


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    from .integration import unload_entry

    return await unload_entry(hass, entry)


async def async_remove_entry(hass: HomeAssistant, entry: ConfigEntry) -> None:
    from .integration import history_path, registry_path

    await hass.async_add_executor_job(registry_path(hass, entry).unlink, True)
    await hass.async_add_executor_job(history_path(hass, entry).unlink, True)
