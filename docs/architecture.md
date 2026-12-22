# Architecture

```mermaid
flowchart TD
  UI[Global or entity dashboard card] --> Actions[Home Assistant actions]
  AUTO[Automation] --> Actions
  Actions --> Auth[Authorization and target validation]
  Auth --> Manager[Timer manager]
  Manager --> Store[Atomic JSON registry on config volume]
  Manager --> Clock[HA UTC scheduler]
  Clock --> Manager
  Manager --> Dispatch[Recheck actor and target]
  Dispatch --> Device[light or switch turn_on / turn_off]
  Manager --> Events[Lifecycle events]
  Manager --> History[Bounded result history]
  Manager --> Notifications[Opt-in local HA notification]
  UI --> Manual[Optional explicit power control]
  Manual --> Device
  UI --> Query[Shared authorized list endpoint]
  Query --> Manager
```

## Design

The integration has a pure Python timer manager and a Home Assistant adapter. The manager owns the registry, concurrency, validation, deadline calculations, and storage transactions. HA supplies the scheduler, authorization and action execution. No polling is required in the backend. The browser refreshes its countdown locally. The frontend shares a timer store per authenticated HA connection and user. It owns one event subscription, one clock, a single-flight list with invalidation coalescing, and a 10-second fallback poll. The final card disconnect releases the store. Per-entity locks prevent concurrent timer mutations from cards on the same connection; backend validation remains authoritative. No timer action is retried automatically.

Each active record contains an opaque UUID revision, entity ID, optional registry entry ID, action, UTC deadline, optional originating user ID, optional remaining paused seconds and optional notification flag. Start, replace, extend, pause, resume, and cancel save the proposed registry before publishing it in memory. Each scheduled callback captures its revision and becomes a no-op if the record no longer matches. A global lock serializes mutations and dispatch. The execution attempt consumes the record durably before calling the device. A crash between consumption and dispatch can lose an action; it will not cause an automatic replay. Exactly-once physical execution is not offered.

Persisted state is a versioned JSON object. Use an atomic file replacement with an fsync and surface write errors rather than depend on a delayed save. Keep the file under the persistent HA config directory. Fail setup on malformed data rather than silently overwrite it. On startup, discard expired running records, schedule future running records, and restore paused records without arming callbacks. In a batch, stage all callbacks, commit the entire registry once, then replace the old handles. History stores at most 200 terminal outcomes in a separate atomic JSON file; failures are logged independently. The dispatch-consumption contract is unchanged. If the registry write fails, do not dispatch. The code must document any limits of fsync on the deployment storage.

## Proposed API

Domain `device_timer`: `start` (entity_id, action, duration_seconds XOR execute_at, replace=false, notify=false), `start_many` (entity_ids, same options), `cancel` (entity_id), `extend` (entity_id, duration_seconds), `pause` and `resume` (entity_id), `list` and `history` (response-only). Explicit replacement uses `start` with `replace: true`. Mutations require HA admin or trusted system context. The global and entity cards use the same timer API. If explicitly enabled for a fixed entity, the separate power button calls the normal HA light or switch action; it never modifies the schedule.

Lifecycle event type: `device_timer_event`; payload includes `event`, `entity_id`, `revision`, `action`, `execute_at`, optional paused_seconds and notify, and an outcome reason when applicable. New events: paused and resumed. This contract does not expose the user ID.

## Card configuration

Card options are validated before they are used. The visual editor uses the HA custom card picker and emits configuration changes; it does not perform device or timer actions. A fixed entity may opt in to a separate power button. Existing card configurations remain timer-only unless configured otherwise. The integration has no dependency on home-specific labels, groups or rules. Other HA automations and manual controls do not cancel or override scheduled actions. Area selection expands the existing visible/available allowlist using a registry snapshot. History is requested on demand, not per-card polling.

## References

- [Home Assistant actions](https://developers.home-assistant.io/docs/dev_101_services/)
- [Home Assistant config flow](https://developers.home-assistant.io/docs/config_entries_config_flow_handler/)
- [HACS integration requirements](https://hacs.xyz/docs/publish/integration/)
