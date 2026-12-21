"""Load the repository integration through the real Home Assistant loader."""
from pathlib import Path

import custom_components
import pytest
from homeassistant import loader

pytest_plugins = ["pytest_homeassistant_custom_component"]


@pytest.fixture(autouse=True)
async def custom_integrations(hass, enable_custom_integrations, monkeypatch):
    """Make the checked-out custom components visible to the HA test loader."""
    component_dir = Path(__file__).resolve().parents[1] / "custom_components"
    monkeypatch.setattr(custom_components, "__path__", [str(component_dir)])
    hass.data.pop(loader.DATA_CUSTOM_COMPONENTS, None)
    integrations = await loader.async_get_custom_components(hass)
    assert "device_timer" in integrations, f"Integration not discovered in {component_dir}"
