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
url: /device_timer/device-timer-card.js?v=0.2.0
type: module
```

Global card:

```yaml
type: custom:device-timer-card
```

Compact global card (the timer controls expand only when requested; active timers stay visible):

```yaml
type: custom:device-timer-card
compact: true
```

Optional scope: set `entities: [switch.test_socket, light.test_room]` to restrict the global card, or `entity: switch.test_socket` to bind it to a single entity. Existing scoped configurations with `compact: true` use the compact layout.

Dedicated single-device tile (no entity picker; compact by default):

```yaml
type: custom:device-timer-entity-card
entity: switch.test_socket
title: Test socket # optional; defaults to the friendly name
```

The tile displays the current device state and a timer button. Tap the timer button to choose the on/off action and duration, then confirm with **Start timer**. An active timer displays its countdown and the extend/cancel controls. To replace it, open the timer controls again and confirm the replacement. The timer button only opens the timer editor. Enable the optional power control to turn the fixed entity on or off directly. The power control calls the normal HA device action and does not create, cancel, replace or delay a timer. Manual changes and automations remain independent of the scheduled action. Both card types use the same JS module; do not add another resource.

The card picker lists **Device Timer** and **Device Timer Entity**. Both have a visual editor. For example, a fixed-entity card with customized controls:

```yaml
type: custom:device-timer-entity-card
entity: light.test_room
show_toggle: true
default_action: turn_off
default_minutes: 15
presets: [5, 15, 45, 120]
extend_presets: [5, 30]
```

| Option | Default | Description |
| --- | --- | --- |
| `show_toggle` | `false` | Show a separate power button for an allowed fixed entity. New entity cards added from the picker opt in. Existing YAML is unchanged. |
| `default_action` | `turn_off` | Initial timer action: `turn_on` or `turn_off`. |
| `default_minutes` | `30` | Initial duration, 1–10080 whole minutes. |
| `presets` | `[5, 15, 30, 60]` | Start duration buttons. Up to 8 unique whole minutes, 1–10080. Set `[]` to hide. |
| `extend_presets` | `[5, 15]` | Additional duration buttons, same bounds. Set `[]` to hide. |

The optional power button is disabled for unknown or unavailable states and reflects the actual HA state; it does not optimistically change the state. Device Timer is generic and does not infer critical equipment or interpret installation-specific labels. Use the existing `entity` or `entities` card options to select suitable devices. These are presentation filters, not authorization controls.

The scope is a UI filter, not an authorization boundary. Cards require an admin; all service calls are checked on the backend. The countdown uses the stored UTC deadline and the browser clock. Cards on the same authenticated HA connection share one authoritative list, event subscription, clock and 10-second fallback poll. The store coalesces concurrent reads and refreshes after an event or mutation, rejects stale snapshots, and stops listening when the last card leaves. Mutations on the same entity are blocked while a command is in flight; independent entities remain independent. WebSocket list and action requests have timeouts of 8 and 15 seconds respectively. If the action response is lost, check the active timers before retrying; the card never repeats a mutation automatically. Cards support EN and PT-BR.

## Kubernetes / GitOps

See [operator provisioning](docs/operator.md) for declarative installation, config entry adoption and automatic Lovelace resource registration. Do not register a second manual resource when the operator manages the card.

## HACS custom repository

After reviewing the release, add `the-lab-zone/device-timer` as an integration custom repository in HACS, download it, and follow the configuration steps above. HACS default-store inclusion and formal publication are not yet complete. The built card is included in the integration directory; no separate frontend dependency is required on Home Assistant.

## Development

Run `python -m unittest discover -s tests -v` for the pure Python tests. Run `python -m pytest tests_ha -v --asyncio-mode=auto` with `pytest-homeassistant-custom-component==0.13.375` (HA 2026.10.4, Python 3.14) using the [upstream HA 2026.10.4 constraints](https://raw.githubusercontent.com/home-assistant/core/2026.10.4/homeassistant/package_constraints.txt) to test HA integration. CI also installs the verified release archive in official HA 2026.10.4 and 2026.12.2 containers to test integration behavior and cold restart. See [compatibility and release engineering](docs/release.md) for the test scope, manual release workflow and rollback procedure. Check the matrix results for the intended commit before deployment.

For the frontend, run `npm ci`, `npm run check`, `npm test`, and `npm run build` inside `frontend/`. Run `bash tests/smoke.sh` with a working Chromium or Chrome installation to exercise card controls with a mocked HA connection. The generated JS is checked in under the integration and copied byte-for-byte to the repository root for the operator plugin resolver. The release builder rejects a missing or divergent copy. Verify dashboard interactions in a real HA instance before release.

Licensed under Apache-2.0. The bundled Lit runtime license is in `custom_components/device_timer/www/THIRD_PARTY_LICENSES.txt`.
