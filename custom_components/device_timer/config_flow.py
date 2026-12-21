"""Configure one local timer manager."""

from homeassistant.config_entries import ConfigFlow, ConfigFlowResult

from .integration import DOMAIN


class DeviceTimerConfigFlow(ConfigFlow, domain=DOMAIN):
    VERSION = 1

    async def async_step_user(self, user_input=None) -> ConfigFlowResult:
        self._async_abort_entries_match()
        if user_input is not None:
            return self.async_create_entry(title="Device Timer", data={})
        return self.async_show_form(step_id="user")
