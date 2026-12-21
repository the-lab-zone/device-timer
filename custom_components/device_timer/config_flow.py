"""Configure one local timer manager."""

from homeassistant.config_entries import ConfigFlow, ConfigFlowResult

from .integration import DOMAIN


class DeviceTimerConfigFlow(ConfigFlow, domain=DOMAIN):
    VERSION = 1

    async def async_step_user(self, user_input=None) -> ConfigFlowResult:
        self._async_abort_entries_match()
        # No configuration fields are required. Complete in one request so API
        # clients and operators can provision this single config entry.
        return self.async_create_entry(title="Device Timer", data={})
