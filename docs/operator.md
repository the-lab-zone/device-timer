# Provision Device Timer with Home Assistant Operator

For Home Assistant Operator 1.7.2 and newer compatible versions, use separate resources for code installation, configuration, and the Lovelace module. The Operator reads a GitHub source archive at the specified ref; it does not consume the manual installation ZIP or its checksum. Pin the exact published release commit in all repository resources. The root JS distribution file is a byte-for-byte copy of the built integration card, verified by CI and the release builder.

The integration is single-entry and, starting with 0.1.1, its user config flow creates the entry with no submitted fields. An existing entry can be adopted without recreating it. The config flow VERSION remains unchanged. v0.3.0 reads earlier registry records and adds optional paused/notification fields plus a separate history file. Cancel all running and paused timers before rolling back to older versions. Cancel active timers before installation or upgrade and verify backups; installation of a community integration triggers a HA rollout.

## Stage 1 — Install code

```yaml
apiVersion: ha.homeassistant.io/v1
kind: HomeAssistantCommunityRepository
metadata:
  name: device-timer
spec:
  homeAssistantRef:
    name: home
  category: integration
  repository: the-lab-zone/device-timer
  ref: RELEASE_COMMIT_SHA
```

Wait for the new HA pod and matching repository status Installed/Ready. A sync wave does not by itself prove installation readiness.

## Stage 2 — Configure or adopt

```yaml
apiVersion: ha.homeassistant.io/v1
kind: HomeAssistantIntegration
metadata:
  name: device-timer
spec:
  homeAssistantRef:
    name: home
  domain: device_timer
```

The operator detects and adopts an already configured entry. Otherwise, the one-request zero-input flow creates one. Confirm the entry ID remains the same on upgrade/adoption. Do not delete or recreate a config entry to upgrade the code: removal deletes the timer registry and history. Keep the configuration map empty. Do not delete this CR unless intentionally uninstalling the integration.

## Stage 3 — Install and register card

```yaml
apiVersion: ha.homeassistant.io/v1
kind: HomeAssistantCommunityRepository
metadata:
  name: device-timer-card
spec:
  homeAssistantRef:
    name: home
  category: plugin
  repository: the-lab-zone/device-timer
  ref: RELEASE_COMMIT_SHA
```

For 1.7.2 the operator installs the single root JS file at `/config/www/community/device-timer-card.js` and registers `/local/community/device-timer-card.js` as a module in storage-mode Lovelace resources. It does not change dashboard configurations. If resources are YAML-managed, declare the module URL in the existing resource list instead. Do not switch resource modes just to install this card. Check for an earlier manual resource at `/device_timer/device-timer-card.js` and remove only the redundant Device Timer registration after verifying the operator-managed resource. Never remove another card's registration.

Wait for operator readiness, verify resource registration and test a scoped card with a non-critical entity on a fresh desktop/mobile browser. Operator CRD and real-cluster reconciliation are separate from the HA container tests. No timers are created automatically by these resources.
