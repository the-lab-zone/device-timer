# Delivery plan

Each change uses a reviewable PR. Merge from the bottom up. Keep tests with the code. Do not deploy to a live home in the development phase.

1. Product requirements, architecture, license and delivery plan.
2. Pure Python timer manager, clock and storage contracts, atomic registry, and deterministic tests.
3. Home Assistant integration: manifest, config flow, services, scheduler adapter, events, permissions and integration tests. Target Home Assistant 2026.12 initially; verify against an isolated instance.
4. Dashboard cards and translations. Build and test the assets, then package the HACS custom repository and a versioned release.
5. Smart House: review target release and existing automation policies; add a separate GitOps PR for a pinned build. Validate with a non-critical light or switch, then verify cancel, replace, extension, restart, and unavailable-target behavior. Do not expose critical entities by default in deployment dashboards.

## v0.2.0

Add the visual card editor and picker entries, opt-in fixed-entity power control, configurable defaults and presets, and a shared frontend timer store. Keep backend timer services and scheduling behavior unchanged. Validate the existing cards, card configuration, simultaneous card updates, reconnects, timeout recovery, admin guard and independent manual power control.

## v0.3.0

- Add offset-aware absolute deadlines, persistent pause/resume and atomic multi-entity start.
- Add manager multi-selection and area expansion constrained by the existing `entities` allowlist; empty list stays restrictive.
- Add bounded, persistent terminal-result history and opt-in local notifications. Keep the live registry independent of history availability.
- Cover legacy registry import, stale callbacks, batch rollback, paused restart, UTC bounds, scope, history and permissions. Validate desktop/mobile and the isolated HA runtime matrix before release.

## Release gate

- Unit tests and Home Assistant integration tests pass.
- Frontend build and tests pass; cards work in HA desktop and mobile views (EN and PT-BR).
- Restart behavior and failure modes are validated with non-critical devices.
- Install/uninstall/upgrade and rollback instructions are tested.
- No production deployment or version tag without review.
