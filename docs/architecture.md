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
  UI --> Query[Authorized list endpoint]
  Query --> Manager
```

## Design

The integration has a pure Python timer manager and a Home Assistant adapter. The manager owns the registry, concurrency, validation, deadline calculations, and storage transactions. HA supplies the scheduler, authorization and action execution. No polling is required in the backend. The browser may refresh its countdown locally.

Each active record contains an opaque UUID revision, entity ID, optional registry entry ID, action, UTC deadline, and optional originating user ID. Start, replace, extend, and cancel save the proposed registry before publishing it in memory. Each scheduled callback captures its revision and becomes a no-op if the record no longer matches. A global lock serializes mutations and dispatch. The execution attempt consumes the record durably before calling the device. A crash between consumption and dispatch can lose an action; it will not cause an automatic replay. Exactly-once physical execution is not offered.

Persisted state is a versioned JSON object. Use an atomic file replacement with an fsync and surface write errors rather than depend on a delayed save. Keep the file under the persistent HA config directory. Fail setup on malformed data rather than silently overwrite it. On startup, discard expired records and schedule future records. If the registry write fails, do not dispatch. The code must document any limits of fsync on the deployment storage.

## Proposed API

Domain `device_timer`: `start` (entity_id, action, duration_seconds, replace=false), `cancel` (entity_id), `extend` (entity_id, duration_seconds), `list` (response-only). Explicit replacement uses `start` with `replace: true`. Mutations require HA admin or trusted system context. The global and entity cards use the same API; no direct device actions are issued by the cards.

Lifecycle event type: `device_timer_event`; payload includes `event`, `entity_id`, `revision`, `action`, `execute_at`, and an outcome reason when applicable. This contract does not expose the user ID.

## References

- [Home Assistant actions](https://developers.home-assistant.io/docs/dev_101_services/)
- [Home Assistant config flow](https://developers.home-assistant.io/docs/config_entries_config_flow_handler/)
- [HACS integration requirements](https://hacs.xyz/docs/publish/integration/)
