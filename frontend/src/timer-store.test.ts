import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Hass, Timer } from './config.ts';
import { getTimerStore, type Snapshot } from './timer-store.ts';

const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
};
const timer: Timer = { entity_id: 'light.room', action: 'turn_off', execute_at: '2027-01-01T00:00:00Z', revision: 'one' };
test('many cards share one store, subscription, clock and poll; last detach cleans up', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const listeners = new Set<() => void>();
  let reads = 0;
  let timers: Timer[] = [];
  const hass: Hass = {
    states: {}, language: 'en', user: { id: 'admin', is_admin: true },
    connection: {
      async subscribeEvents<T>(callback: (event: T) => void) {
        const f = () => callback({} as T);
        listeners.add(f); return async () => { listeners.delete(f); };
      },
    },
    async callWS<T>() { reads++; return { response: { timers: [...timers] } } as T; },
  };
  const snapshots: Snapshot[] = [];
  const store = getTimerStore(hass);
  const detach = Array.from({ length: 20 }, (_, i) => {
    assert.equal(getTimerStore({ ...hass }), store);
    return store.attach(s => { snapshots[i] = s; });
  });
  try {
    await flush();
    assert.equal(listeners.size, 1);
    assert.ok(reads <= 2);
    assert.equal(snapshots.every(s => s.ready), true);
    const before = reads;
    t.mock.timers.tick(10000);
    await flush();
    assert.equal(reads, before + 1);
    timers = [timer];
    for (const listener of listeners) listener();
    await flush();
    assert.equal(snapshots.every(s => s.timers[0]?.revision === timer.revision), true);
    for (const d of detach.slice(0, -1)) d();
    assert.equal(listeners.size, 1);
  } finally {
    detach.forEach(d => d());
    await flush();
  }
  assert.equal(listeners.size, 0);
  const after = reads;
  t.mock.timers.tick(20000);
  await flush();
  assert.equal(reads, after);
  assert.notEqual(getTimerStore(hass), store);
});

test('invalidate an in-flight read, coalesce event bursts and ignore stale results', async () => {
  const initial = deferred<unknown>();
  let requests = 0;
  const hass: Hass = {
    states: {}, language: 'en', user: { id: 'admin', is_admin: true },
    async callWS<T>() {
      requests++;
      return (requests === 1 ? initial.promise : { response: { timers: [timer] } }) as T;
    },
  };
  const store = getTimerStore(hass);
  let current!: Snapshot;
  const detach = store.attach(s => { current = s; });
  try {
    const a = store.refresh(true);
    const b = store.refresh(true);
    const c = store.refresh(true);
    assert.equal(requests, 1);
    initial.resolve({ response: { timers: [] } });
    await Promise.all([a, b, c]);
    assert.equal(requests, 2);
    assert.deepEqual(current.timers, [timer]);
    assert.equal(current.ready, true);
    assert.throws(() => getTimerStore({ ...hass, user: { id: 'guest', is_admin: false } }));
    assert.notEqual(getTimerStore({ ...hass, user: { id: 'another-admin', is_admin: true } }), store);
  } finally { detach(); }
});

test('a timer mutation locks only its entity across the store', async () => {
  const pending = deferred<unknown>();
  let mutations = 0;
  const hass: Hass = {
    states: {}, language: 'en', user: { is_admin: true },
    async callWS<T>(msg: Record<string, unknown>) {
      if (msg.service === 'list') return { response: { timers: [] } } as T;
      mutations++;
      return pending.promise as Promise<T>;
    },
  };
  const store = getTimerStore(hass);
  let snapshot!: Snapshot;
  const detach = store.attach(s => { snapshot = s; });
  try {
    await flush();
    const first = store.mutate('start', { entity_id: 'light.room' }, () => {});
    assert.equal(snapshot.locked.has('light.room'), true);
    assert.equal(snapshot.locked.has('switch.other'), false);
    assert.equal(await store.mutate('start', { entity_id: 'light.room' }, () => {}), false);
    const second = store.mutate('cancel', { entity_id: 'switch.other' }, () => {});
    assert.equal(mutations, 2);
    pending.resolve({});
    assert.equal(await first, true);
    assert.equal(await second, true);
    assert.equal(snapshot.locked.size, 0);
  } finally { detach(); }
});

test('batch locks every selected entity atomically, and history is fetched only on request', async () => {
  const pending = deferred<unknown>();
  const requests: string[] = [];
  const hass: Hass = {states:{},language:'en',user:{is_admin:true},
    async callWS<T>(msg: Record<string, unknown>) {
      requests.push(String(msg.service));
      if (msg.service === 'list') return {response:{timers:[]}} as T;
      if (msg.service === 'history') return {response:{entries:[]}} as T;
      return pending.promise as Promise<T>;
    }};
  const store = getTimerStore(hass);
  let snapshot!: Snapshot;
  const detach=store.attach(s=>snapshot=s);
  try {
    await flush();
    assert.ok(!requests.includes('history'));
    const batch=store.mutate('start_many',{entity_ids:['light.room','switch.socket']},()=>{});
    assert.deepEqual([...snapshot.locked].sort(), ['light.room','switch.socket']);
    assert.equal(await store.mutate('pause',{entity_id:'switch.socket'},()=>{}),false);
    assert.equal(await store.mutate('start_many',{entity_ids:['light.other','light.room']},()=>{}),false);
    assert.ok(!snapshot.locked.has('light.other'));
    pending.resolve({});
    assert.equal(await batch,true);
    assert.equal(snapshot.locked.size,0);
    assert.deepEqual(await store.history(),[]);
    assert.equal(requests.filter(s=>s==='history').length,1);
  } finally { detach(); }
});
