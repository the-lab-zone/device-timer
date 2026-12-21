# Delivery plan

Each change uses a reviewable PR. Merge from the bottom up. Keep tests with the code. Do not deploy to a live home in the development phase.

1. Product requirements, architecture, license and delivery plan.
2. Pure Python timer manager, clock and storage contracts, atomic registry, and deterministic tests.
3. Home Assistant integration: manifest, config flow, services, scheduler adapter, events, permissions and integration tests. Target Home Assistant 2026.12 initially; verify against an isolated instance.
4. Dashboard cards and translations. Build and test the assets and prepare HACS custom repository support.
5. Compatibility and release engineering: verified archive and SHA-256 checksum, runtime smoke tests on HA 2026.10.4 and 2026.12.2, manually triggered release preparation, install and rollback documentation.
6. Smart House: review target release and existing automation policies; add a separate GitOps PR for a pinned build. Validate with a non-critical light or switch, then verify cancel, replace, extension, restart, and unavailable-target behavior. Do not expose critical entities by default in deployment dashboards.

## Release gate

- Unit tests and Home Assistant integration tests pass, including both official HA runtime smoke matrix jobs for the packaged integration.
- Frontend build and tests pass; cards work in HA desktop and mobile views (EN and PT-BR).
- Restart behavior and failure modes are validated with non-critical devices.
- Install/uninstall/upgrade and rollback instructions are tested.
- No production deployment or version tag without review.
