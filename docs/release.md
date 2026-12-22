# Compatibility and release engineering

## Compatibility gate

The CI tests the pure Python manager and the HA test harness on 2026.10.4. It also builds the frontend, runs its browser smoke test, verifies the build is reproducible, then creates a ZIP file and SHA-256 checksum. The runtime smoke matrix installs that exact archive in an isolated config directory and runs it in the official HA container images for **2026.10.4 and 2026.12.2**. The script checks the installed HA version, config flow, served frontend asset, admin service authorization, actual UTC scheduler, start/extend/replace/cancel, absolute batch start, pause/resume and history, config entry reload, cold restart with future, paused and missed timers, and uninstall. It uses only synthetic switch states and fake device handlers, with no container network access. Both matrix jobs must pass.

The HA runtime gate is not a physical device or desktop/mobile UI validation. Test the intended HA deployment and non-critical real entities separately before production use.

## Prepare a release

1. Make sure the CI on `main` passes and the intended version is consistent in `custom_components/device_timer/manifest.json`, `frontend/package.json` and `frontend/package-lock.json`.
2. In GitHub Actions, use **Prepare release** on `main`. Supply `tag` in the format `vMAJOR.MINOR.PATCH` (for example `v0.3.0`, without a dot after `v`). Leave `create_draft` false for a dry run. The workflow reruns the whole CI on that exact commit and generates the verified artifact; no tag or release is created in dry-run mode.
3. After reviewing the CI results and release notes, run the workflow again with `create_draft: true`. It checks that the tag does not already exist and prepares a **draft** GitHub release targeting the tested commit with `device_timer.zip` and `device_timer.zip.sha256`. This is a separate intentional action. There is no automatic public release on pushes or tags.
4. Review the draft, the commit and SHA-256, and any pending target-environment tests before publishing. Publishing is manual. Do not change the published assets. If a release needs a correction, create a new version.

## Manual test installation

Use an isolated HA instance with a persistent config volume and a non-critical test light/switch. Download both assets from the reviewed release. In a temporary directory run:

```sh
sha256sum -c device_timer.zip.sha256
unzip -l device_timer.zip
unzip device_timer.zip -d ./device-timer-package
```

The archive contains `custom_components/device_timer/`, the license and README. Copy only the integration directory into the isolated HA config directory under `custom_components/`. Restart HA, configure the integration and add the card resource as described in the [README](../README.md). Confirm its version in Settings > Devices & services. Never copy or replace a registry file while Home Assistant is running.

For a HACS custom repository, the pinned release source archive includes the integration directory and built JS. No extra frontend install is needed. The [GitOps operator installation path](operator.md) is a separate deployment PR and must pin a reviewed version; do not track `main` in production.

## Upgrade and rollback

- Cancel all running and paused timers before upgrade or rollback. v0.3.0 reads v0.2.0 records; older versions cannot read paused or notification-enabled records. History is a separate bounded file not used by v0.2.0. Verify the list is empty. Do not restore old active timers by copying an outdated registry backup.
- Stop HA, back up the config volume and retain the previous integration directory or pinned deployment revision. Install the reviewed integration directory from the new archive. Remove stale code files rather than overlaying partial versions.
- Restart HA, verify the integration loads, confirm the card resource URL's version query, and test with a non-critical entity. If the upgrade fails, stop HA and restore the previous code (or GitOps version). Preserve the config entry and current empty registry when the versions are compatible. If storage is incompatible, restore the consistent pre-upgrade backup only after confirming there were no active timers. Never use a timer as a safety mechanism.
- To uninstall, cancel timers, remove the config entry through Home Assistant, remove the dashboard cards/resource and stop HA before removing integration files. Removing the config entry deletes the registry and history. Restart HA and check that the integration and resource are gone.

## Local package verification

```sh
python scripts/package_release.py --tag v0.3.0 --out dist
(cd dist && sha256sum -c device_timer.zip.sha256)
```

The builder checks the three version fields, required files (including brand images and action icons), archive contents and file digest. It also verifies that the single root JavaScript artifact for the Operator plugin is byte-for-byte identical to the bundled integration card. It excludes bytecode caches and other repository files. ZIP entry names, timestamps and modes are deterministic for the same content and compression toolchain.
