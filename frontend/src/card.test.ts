import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACTION_TIMEOUT_MS, LIST_TIMEOUT_MS } from './utils.ts';
import './device-timer-card.ts';

// Lit's Node DOM shim permits testing the card's state transitions without
// mounting a browser DOM. The browser smoke test covers actual rendering.
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
};

test('server timer event updates a pending start and another card; lost replies recover', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const subscribers = new Set<(event: unknown) => void>();
  const calls: string[] = [];
  let timers: Record<string, unknown>[] = [];
  let startReply = deferred<unknown>();
  let lostList = false;
  const hass = {
    language: 'pt-BR',
    user: { is_admin: true },
    states: { 'switch.socket': { state: 'on', attributes: {} } },
    connection: {
      async subscribeEvents(callback: (event: unknown) => void, eventType: string) {
        assert.equal(eventType, 'device_timer_event');
        subscribers.add(callback);
        return async () => { subscribers.delete(callback); };
      },
    },
    async callWS(message: any) {
      calls.push(message.service);
      if (message.service === 'list') {
        if (lostList) return new Promise(() => {});
        return { response: { timers: [...timers] } };
      }
      assert.equal(message.service, 'start');
      const data = message.service_data;
      const timer = {
        entity_id: data.entity_id, action: data.action,
        execute_at: '2026-12-22T04:00:00Z', revision: 'started-' + calls.length,
      };
      timers = [timer];
      for (const callback of subscribers) callback({ data: { ...timer, event: 'started' } });
      return startReply.promise;
    },
  };
  const card = (type: string, config: unknown): any => {
    const el = new (customElements.get(type)!)();
    Object.defineProperty(el, 'isConnected', { value: true });
    (el as any).setConfig(config);
    (el as any).hass = hass;
    (el as any).syncConnection();
    return el;
  };
  const tile = card('device-timer-entity-card', { entity: 'switch.socket' });
  const global = card('device-timer-card', { compact: true });
  try {
    await flush();
    assert.equal(subscribers.size, 1);
    assert.ok(calls.filter(service => service === 'list').length <= 2, 'One shared initial list plus subscription reconciliation');
    assert.equal(tile.ready, true);
    tile.editorOpen = true;
    const start = tile.start(new Event('submit'));
    await flush();
    assert.equal(tile.busy, true);
    assert.equal(global.locked.has('switch.socket'), true);
    assert.equal(tile.editorOpen, false);
    assert.deepEqual(tile.timers, timers);
    assert.deepEqual(global.timers, timers);

    // The action succeeded but the follow-up read never responds.
    lostList = true;
    startReply.resolve({});
    await flush();
    t.mock.timers.tick(LIST_TIMEOUT_MS);
    await start;
    assert.equal(tile.busy, false);
    assert.equal(tile.ready, false);
    assert.match(tile.loadError, /tempo limite/);
    assert.deepEqual(tile.timers, timers);
    lostList = false;
    await tile.refresh();
    assert.equal(tile.ready, true);
    assert.equal(tile.loadError, '');

    // An event from another client updates both cards without navigation.
    const cancelled = timers[0];
    timers = [];
    for (const callback of subscribers) callback({ data: { ...cancelled, event: 'cancelled' } });
    await flush();
    assert.deepEqual(tile.timers, []);
    assert.deepEqual(global.timers, []);

    // The server commits the next timer, but the action reply is lost.
    startReply = deferred<unknown>();
    tile.editorOpen = true;
    const lostAck = tile.start(new Event('submit'));
    await flush();
    assert.equal(tile.editorOpen, false);
    assert.equal(tile.timers.length, 1);
    t.mock.timers.tick(ACTION_TIMEOUT_MS);
    await lostAck;
    assert.equal(tile.busy, false);
    assert.equal(tile.ready, true);
    assert.match(tile.actionError, /Confira os timers ativos/);
    assert.equal(calls.filter(service => service === 'start').length, 2);
    // A late reply must not restore the previous busy state or replay anything.
    startReply.resolve({});
    await flush();
    assert.equal(tile.busy, false);
    assert.equal(calls.filter(service => service === 'start').length, 2);

    tile.hass = { ...hass, user: { is_admin: false } };
    tile.syncConnection();
    await flush();
    assert.equal(subscribers.size, 1);
    assert.deepEqual(tile.timers, []);
  } finally {
    tile.releaseStore();
    global.releaseStore();
    await flush();
  }
  assert.equal(subscribers.size, 0);
});

test('optional power control is independent of active timers and respects device state and admin access', async () => {
  const calls: any[] = [];
  const timers = [{ entity_id: 'switch.socket', action: 'turn_off', execute_at: '2027-01-01T00:00:00Z', revision: 'active' }];
  const hass = {
    language: 'en', user: { is_admin: true },
    states: { 'switch.socket': { state: 'on', attributes: {} } },
    async callWS(msg: any) { calls.push(msg); return msg.service === 'list' ? { response: { timers } } : {}; },
  };
  const card: any = new (customElements.get('device-timer-entity-card')!)();
  Object.defineProperty(card, 'isConnected', { value: true });
  card.hass = hass;
  card.setConfig({ entity: 'switch.socket' });
  card.syncConnection();
  try {
    await flush();
    await card.toggleDevice();
    assert.equal(calls.filter(c => c.domain === 'switch').length, 0);
    card.setConfig({ entity: 'switch.socket', show_toggle: true, default_minutes: 7, default_action: 'turn_on', presets: [7, 20] });
    assert.equal(card.minutes, 7);
    assert.equal(card.action, 'turn_on');
    card.minutes = 20;
    card.editorOpen = true;
    card.setConfig({ entity: 'switch.socket', show_toggle: true, default_minutes: 7, default_action: 'turn_on', presets: [7, 20] });
    assert.equal(card.minutes, 20);
    assert.equal(card.editorOpen, true);
    await card.toggleDevice();
    assert.deepEqual(calls.at(-1), { type: 'call_service', domain: 'switch', service: 'turn_off', service_data: { entity_id: 'switch.socket' } });
    assert.deepEqual(card.timers, timers);
    assert.equal(calls.filter(c => c.domain === 'device_timer' && c.service !== 'list').length, 0);
    card.hass = { ...hass, states: { 'switch.socket': { state: 'off', attributes: {} } } };
    await card.toggleDevice();
    assert.equal(calls.at(-1).service, 'turn_on');
    card.hass = { ...hass, states: { 'switch.socket': { state: 'unavailable', attributes: {} } } };
    await card.toggleDevice();
    card.hass = { ...hass, user: { is_admin: false } };
    await card.toggleDevice();
    assert.equal(calls.filter(c => c.domain === 'switch').length, 2);
    assert.deepEqual(card.timers, timers);
  } finally { card.releaseStore(); }
});
