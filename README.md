# Device Timer

Local, one-shot timers for Home Assistant lights and switches. Schedule an on or off action, without creating a timer helper for each entity.

**Status:** development; not yet released. Do not use this software as a safety timer.

- [Product requirements](docs/product-requirements.md)
- [Architecture](docs/architecture.md)
- [Delivery plan](docs/delivery-plan.md)

## Test installation (not production)

Copy `custom_components/device_timer` into the HA config directory under `custom_components/`. Restart Home Assistant, add Device Timer in **Settings > Devices & services > Add integration**. Use a non-critical light or switch only.

```yaml
action: device_timer.start
data:
  entity_id: switch.test_socket
  action: turn_off
  duration_seconds: 1800
```

Use `device_timer.cancel` with the entity ID, `device_timer.extend` with the entity ID and additional seconds, or `device_timer.start` with `replace: true`. `device_timer.list` returns `{timers: [...]}` as response data. Mutations and queries require an HA admin or a trusted system automation. Each config entry stores its registry in `device_timer.<entry-id>.json` in the persistent config directory; removing the integration deletes that registry. Do not edit it while HA is running.

An expired timer missed during restart is skipped. The integration does not block presence automations or cancel on manual changes. If a persistence write cannot be confirmed, timers are disarmed until reload. An unavailable target, revoked admin or changed registry identity fails at dispatch. For unregistered entities, only the entity ID can be checked. A dispatched service is not confirmation of a physical state change.

## Development

Run `python -m unittest discover -s tests -v` for the pure Python tests. Run `python -m pytest tests_ha -v --asyncio-mode=auto` with `pytest-homeassistant-custom-component==0.13.375` (HA 2026.10.4, Python 3.14) using the [upstream HA 2026.10.4 constraints](https://raw.githubusercontent.com/home-assistant/core/2026.10.4/homeassistant/package_constraints.txt) to test HA integration. HA 2026.12 is the target for isolated validation; do not assume compatibility until tests pass there.

Licensed under Apache-2.0.
