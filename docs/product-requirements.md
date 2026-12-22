# Device Timer — product requirements

## Goal

A Home Assistant user can schedule a one-shot on/off action for an existing light or switch from a dashboard or automation. The user can manage multiple independent timers without pre-created helpers. The integration works locally and does not need MQTT, an external service, or a database.

## MVP

| ID | Requirement | Acceptance criterion |
|---|---|---|
| R1 | Start | An admin can schedule `turn_on` or `turn_off` for one existing `light` or `switch` with a duration of 1 second to 7 days. |
| R2 | Independence | Up to 100 timers can coexist, at most one per entity. A second start for an entity fails unless replacement is explicit. |
| R3 | Cancel | Cancel by entity; a successful cancellation before dispatch prevents the scheduled action. |
| R4 | Extend | Extend a running timer from its current deadline. Reject extensions beyond 7 days from now or after the deadline. |
| R5 | Replace | Explicit replacement atomically changes action and deadline. A stale callback cannot dispatch the old timer. |
| R6 | Restore | Restore future deadlines after restart from the Home Assistant config volume. A missed deadline is skipped and reported, not replayed. |
| R7 | Query | An authorized user can list all timers and their UTC execution times. The UI derives the countdown from the deadline. |
| R8 | Events | Emit lifecycle events for start, replace, extend, cancel, skip, completion and failure. Completion means the HA service returned successfully, not that physical equipment confirmed its state. |
| R9 | UI | Provide a global dashboard card and an entity-scoped card with start, cancel, extend, replace and countdown. English and Brazilian Portuguese. |
| R10 | Distribution | Versioned release with integration and frontend assets; manual/HACS custom repository installation instructions. |
| R11 | Authorization | User-initiated management is admin-only in the MVP. Scheduled actions recheck the originating admin and target. Trusted system automations may call the actions without a user context. |
| R12 | Failure safety | Reject invalid targets, actions, durations and malformed registry data. Do not replay actions or silently claim a successful physical state change. |

## v0.2.0 — Card usability

- Both cards appear in the card picker and provide a visual configuration editor. Existing YAML options retain their meaning.
- Optional power control for a fixed entity invokes the ordinary HA device action only. It must not modify the timer or interfere with other automations.
- Configurable initial action, initial duration, start presets and extension presets, with bounded integer validation.
- Share timer queries, event subscription and clock per authenticated frontend connection. Release the shared state when the last card disconnects.
- No installation-specific entity IDs or critical-device classifications in the integration.

## v0.3.0 — Advanced one-shot timers

| ID | Requirement | Acceptance criterion |
|---|---|---|
| R13 | Absolute time | Accept exactly one duration or offset-aware timestamp within the next 7 days. Convert local card input to UTC. Reject past, invalid and ambiguous input without an explicit offset at the API. |
| R14 | Pause/resume | Persist positive remaining whole seconds; no callback is armed while paused, including after restart. Resume creates a new UTC deadline. Extend and cancel also work while paused. |
| R15 | Multiple devices and areas | Start one independent timer per distinct selected light/switch in a single atomic batch, with a shared deadline. Fail the entire batch on conflicts or invalid targets. Require explicit replacement. Area selection expands to an explicit list of available, scoped entities before submission. |
| R16 | Result history | Persist up to 200 newest terminal outcomes with occurrence time and reason, separate from the live registry. Admin-only query and scoped card view; history failure must not change the scheduling outcome. |
| R17 | Notifications | Optional per-timer local persistent HA notification for completed/failed/skipped; no new destination or service configurable by the timer. Existing lifecycle events remain available for user-defined notification automations. |
| R18 | Scope | Preserve `entities`: omitted means all supported entities, empty means none. In both manager modes it constrains selectors, area expansion, active/paused list, and history. A fixed entity can further restrict the scope. No new authorization semantics. |

## Product rules

- Scheduled actions do not hold or override a device state. Manual and automated changes do not cancel a timer or prevent it from executing.
- A timer that expires while Home Assistant is down is skipped, including an on timer. Users can see skipped lifecycle events in automations, logs and the v0.3.0 history. Paused timers do not expire during downtime.
- A scheduled action is not a safety mechanism. Do not use timers for critical equipment or loads that must not be energized unexpectedly.
- A timer is bound to its entity ID and, when available, its entity registry identity. If an entity is renamed, removed, unavailable or replaced, fail rather than redirect the action.
- Timer mutations and dispatch are serialized. Once dispatch has started, cancellation cannot undo it.

## Out of scope

Recurrence, arbitrarily selected HA services, dynamic area/group targets, voice integration, and non-admin UI remain outside v0.3.0. Timers do not override manual control or other automations. Installation-specific critical-device policies remain outside this generic integration.

## Open decisions

Validate the target Home Assistant release in an isolated instance. Before a stable release, review whether households need non-admin management with per-entity permissions and any optional missed-deadline recovery. Keep manual and automated state changes independent of timers.
