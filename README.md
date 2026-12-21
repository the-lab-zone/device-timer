# Device Timer

Local, one-shot timers for Home Assistant lights and switches. Schedule an on or off action, without creating a timer helper for each entity.

**Status:** early release; validate with non-critical devices before production use. Do not use this software as a safety timer.

- [Product requirements](docs/product-requirements.md)
- [Architecture](docs/architecture.md)
- [Delivery plan](docs/delivery-plan.md)
- [Compatibility, release, installation and rollback](docs/release.md)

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

## Dashboard

Add a module resource in **Settings > Dashboards > ⋮ > Resources** (advanced mode) or the corresponding YAML resource list:

```yaml
url: /device_timer/device-timer-card.js?v=0.1.1
type: module
```

Global card:

```yaml
type: custom:device-timer-card
```

Scoped card for a room/device (no device is turned on by adding the card):

```yaml
type: custom:device-timer-card
entity: switch.test_socket
compact: true
```

For a global card with a restricted set of devices, set `entities: [switch.test_socket, light.test_room]`. This is a UI filter, not an authorization boundary. Cards require an admin; all service calls are checked on the backend. The countdown uses the stored UTC deadline and the browser clock; the list refreshes every 10 seconds and after a mutation. The card supports EN and PT-BR.

## Kubernetes / GitOps

See [operator provisioning](docs/operator.md) for declarative installation, config entry adoption and automatic Lovelace resource registration. Do not register a second manual resource when the operator manages the card.

## HACS custom repository

After reviewing the release, add `the-lab-zone/device-timer` as an integration custom repository in HACS, download it, and follow the configuration steps above. HACS default-store inclusion and formal publication are not yet complete. The built card is included in the integration directory; no separate frontend dependency is required on Home Assistant.

## Development

Run `python -m unittest discover -s tests -v` for the pure Python tests. Run `python -m pytest tests_ha -v --asyncio-mode=auto` with `pytest-homeassistant-custom-component==0.13.375` (HA 2026.10.4, Python 3.14) using the [upstream HA 2026.10.4 constraints](https://raw.githubusercontent.com/home-assistant/core/2026.10.4/homeassistant/package_constraints.txt) to test HA integration. CI also installs the verified release archive in official HA 2026.10.4 and 2026.12.2 containers to test integration behavior and cold restart. See [compatibility and release engineering](docs/release.md) for the test scope, manual release workflow and rollback procedure. Check the matrix results for the intended commit before deployment.

For the frontend, run `npm ci`, `npm run check`, `npm test`, and `npm run build` inside `frontend/`. Run `bash tests/smoke.sh` with a working Chromium or Chrome installation to exercise card controls with a mocked HA connection. The generated JS is checked in under the integration and copied byte-for-byte to the repository root for the operator plugin resolver. The release builder rejects a missing or divergent copy. Verify dashboard interactions in a real HA instance before release.

Licensed under Apache-2.0. The bundled Lit runtime license is in `custom_components/device_timer/www/THIRD_PARTY_LICENSES.txt`.
