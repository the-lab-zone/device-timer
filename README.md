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

Use `device_timer.cancel` with the entity ID, `device_timer.extend` with the entity ID and additional seconds, or `device_timer.start` with `replace: true`. Use `device_timer.pause` and `device_timer.resume` with the entity ID to freeze or restore the remaining seconds. `device_timer.list` returns `{timers: [...]}` as response data. Mutations and queries require an HA admin or a trusted system automation. Each config entry stores its registry in `device_timer.<entry-id>.json` in the persistent config directory; removing the integration deletes that registry and the separate history file. Do not edit it while HA is running.

A paused timer is restored without a running callback; its remaining duration is preserved across restarts. A running timer whose deadline is missed during restart is skipped. The integration does not block presence automations or cancel on manual changes. If a persistence write cannot be confirmed, timers are disarmed until reload. An unavailable target, revoked admin or changed registry identity fails at dispatch. For unregistered entities, only the entity ID can be checked. A dispatched service is not confirmation of a physical state change.

### Absolute time and batch start

Specify exactly one of `duration_seconds` (1 to 604800 whole seconds) or `execute_at` (ISO 8601 with a UTC offset and a future deadline within 7 days). Use `start_many` for 1–100 distinct entities. The integration validates the entire batch and saves it in a single registry transaction. Every entity gets an independent timer with the same deadline. Existing timers require explicit replacement.

```yaml
action: device_timer.start_many
data:
  entity_ids:
    - switch.test_socket
    - light.test_room
  action: turn_off
  execute_at: "2027-01-15T23:30:00-03:00" # replace with a time within 7 days
  notify: true # optional
```

When paused, `device_timer.list` includes `paused_seconds`. The old `execute_at` is retained for reference only; a paused timer does not dispatch at that time. Extending a paused timer adds seconds to its remaining duration. Resuming starts a new deadline relative to the remaining duration. The timer still rechecks the original actor and entity identity at dispatch.

### History and notifications

`device_timer.history` is an admin-only, response-only action returning `{entries: [...]}` with the newest 200 terminal outcomes (completed, cancelled, failed, skipped), UTC occurrence time, original scheduled action and reason when available. History is stored separately in `device_timer_history.<entry-id>.json`. Older results are evicted. It is not an audit log or evidence of physical state. History starts empty on upgrade; a history write failure is logged and does not change the timer registry or replay a device action.

Set `notify: true` on a start request to create a local Home Assistant persistent notification for completion, failure or a missed deadline. It is disabled by default, never sends an external message, and replaces the prior Device Timer notification for that entity. For mobile push notifications or other destinations, create your own automation that listens for `device_timer_event`; do not hard-code a notifier in the integration.

## Dashboard

Add a module resource in **Settings > Dashboards > ⋮ > Resources** (advanced mode) or the corresponding YAML resource list:

```yaml
url: /device_timer/device-timer-card.js?v=0.3.0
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

Optional scope: set `entities: [switch.test_socket, light.test_room]` to restrict the global card, or `entity: switch.test_socket` to bind it to a single entity. Omitting `entities` allows all lights and switches; an empty list allows none. The same scope restricts the single-device selector, multi-device and area selection, active/paused timers, and displayed history. Existing scoped configurations with `compact: true` use the compact layout.

```yaml
type: custom:device-timer-card
title: Room timers
compact: true
entities:
  - switch.test_socket
  - light.test_room
show_history: true
notify_on_completion: false
```

Use **Multiple devices** to select individual eligible devices or add the eligible, available devices of an area. Area membership is resolved from HA's frontend entity and device registry (entity area overrides device area); the selection is an explicit snapshot, not a dynamic target. Review the selection before starting. The absolute mode uses browser-local date/time, then sends UTC. Nonexistent local times are rejected; for an ambiguous daylight-saving time, use a service call with an explicit offset.

Dedicated single-device tile (no entity picker; compact by default):

```yaml
type: custom:device-timer-entity-card
entity: switch.test_socket
title: Test socket # optional; defaults to the friendly name
```

The tile displays the current device state and a timer button. Pause and resume are available in both card types. Tap the timer button to choose the on/off action and duration, then confirm with **Start timer**. An active timer displays its countdown and the extend/cancel controls. To replace it, open the timer controls again and confirm the replacement. The timer button only opens the timer editor. Enable the optional power control to turn the fixed entity on or off directly. The power control calls the normal HA device action and does not create, cancel, replace or delay a timer. Manual changes and automations remain independent of the scheduled action. Both card types use the same JS module; do not add another resource.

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
| `show_history` | `true` for manager, `false` for fixed cards | Display an on-demand history button; refresh explicitly for new outcomes. |
| `notify_on_completion` | `false` | Initial setting of the local result-notification checkbox for new timers. |

The optional power button is disabled for unknown or unavailable states and reflects the actual HA state; it does not optimistically change the state. Device Timer is generic and does not infer critical equipment or interpret installation-specific labels. Use the existing `entity` or `entities` card options to select suitable devices. These are presentation filters, not authorization controls.

The scope is a UI filter, not an authorization boundary. Cards require an admin; all service calls are checked on the backend. The countdown uses the stored UTC deadline and the browser clock. Cards on the same authenticated HA connection share one authoritative list, event subscription, clock and 10-second fallback poll. The store coalesces concurrent reads and refreshes after an event or mutation, rejects stale snapshots, and stops listening when the last card leaves. Mutations on the same entity are blocked while a command is in flight; a batch locks all selected entities at once. Independent entities remain independent. WebSocket list and action requests have timeouts of 8 and 15 seconds respectively. If the action response is lost, check the active timers before retrying; the card never repeats a mutation automatically. Cards support EN and PT-BR.

## Kubernetes / GitOps

See [operator provisioning](docs/operator.md) for declarative installation, config entry adoption and automatic Lovelace resource registration. Do not register a second manual resource when the operator manages the card.

## HACS custom repository

After reviewing the release, add `the-lab-zone/device-timer` as an integration custom repository in HACS, download it, and follow the configuration steps above. HACS default-store inclusion and formal publication are not yet complete. The built card is included in the integration directory; no separate frontend dependency is required on Home Assistant.

## Development

Run `python -m unittest discover -s tests -v` for the pure Python tests. Run `python -m pytest tests_ha -v --asyncio-mode=auto` with `pytest-homeassistant-custom-component==0.13.375` (HA 2026.10.4, Python 3.14) using the [upstream HA 2026.10.4 constraints](https://raw.githubusercontent.com/home-assistant/core/2026.10.4/homeassistant/package_constraints.txt) to test HA integration. CI also installs the verified release archive in official HA 2026.10.4 and 2026.12.2 containers to test integration behavior and cold restart. See [compatibility and release engineering](docs/release.md) for the test scope, manual release workflow and rollback procedure. Check the matrix results for the intended commit before deployment.

For the frontend, run `npm ci`, `npm run check`, `npm test`, and `npm run build` inside `frontend/`. Run `bash tests/smoke.sh` with a working Chromium or Chrome installation to exercise card controls with a mocked HA connection. The generated JS is checked in under the integration and copied byte-for-byte to the repository root for the operator plugin resolver. The release builder rejects a missing or divergent copy. Verify dashboard interactions in a real HA instance before release.

Licensed under Apache-2.0. The bundled Lit runtime license is in `custom_components/device_timer/www/THIRD_PARTY_LICENSES.txt`.
