import type { Hass, Timer, HistoryEntry } from './config.ts';
import { ACTION_TIMEOUT_MS, LIST_TIMEOUT_MS, withTimeout } from './utils.ts';

export type Mutation = 'start' | 'start_many' | 'extend' | 'cancel' | 'pause' | 'resume';
export type MutationData = { entity_id?: string; entity_ids?: string[] } & Record<string, unknown>;
export function mutationTargets(data: MutationData): string[] {
  return data.entity_ids ?? (data.entity_id ? [data.entity_id] : []);
}

export type Snapshot = {
  timers: Timer[]; ready: boolean; error: unknown; now: number; locked: ReadonlySet<string>;
};
type Listener = (state: Snapshot) => void;
const POLL_MS = 10000;
const stores = new WeakMap<object, Map<string, TimerStore>>();

// The connection object is stable across HA state updates. A separate user
// identity prevents a snapshot from being reused across sessions.
export function sessionKey(hass: Hass): object {
  return hass.connection ?? hass.callWS;
}
export function sessionUser(hass: Hass): string {
  return hass.user?.id ?? '';
}

export function getTimerStore(hass: Hass): TimerStore {
  if (!hass.user?.is_admin) throw new Error('Administrator access is required');
  const key = sessionKey(hass);
  const user = sessionUser(hass);
  let sessions = stores.get(key);
  if (!sessions) { sessions = new Map(); stores.set(key, sessions); }
  let store = sessions.get(user);
  if (!store) {
    const map = sessions;
    store = new TimerStore(hass, () => { map.delete(user); });
    sessions.set(user, store);
  }
  store.updateHass(hass);
  return store;
}

export class TimerStore {
  private listeners = new Set<Listener>();
  private snapshot: Snapshot = { timers: [], ready: false, error: null, now: Date.now(), locked: new Set() };
  private disposed = false;
  private poll?: ReturnType<typeof setInterval>;
  private clock?: ReturnType<typeof setInterval>;
  private unsubscribe?: () => Promise<void>;
  private inFlight?: Promise<void>;
  private queued = false;
  private revision = 0;
  private locks = new Set<string>();

  private hass: Hass;
  private onDispose: () => void;
  constructor(hass: Hass, onDispose: () => void) { this.hass = hass; this.onDispose = onDispose; }

  updateHass(hass: Hass) { this.hass = hass; }

  attach(listener: Listener): () => void {
    if (this.disposed) throw new Error('Timer store has been disposed');
    this.listeners.add(listener);
    listener(this.snapshot);
    if (this.listeners.size === 1) {
      this.clock = setInterval(() => {
        if (this.snapshot.timers.length) this.publish({ now: Date.now() });
      }, 1000);
      this.poll = setInterval(() => { void this.refresh(); }, POLL_MS);
      const connection = this.hass.connection;
      if (connection) {
        // Lifecycle events are invalidation hints, not mutation acknowledgements.
        void connection.subscribeEvents(() => {
          if (!this.disposed) void this.refresh(true);
        }, 'device_timer_event').then(unsubscribe => {
          if (this.disposed) void unsubscribe().catch(() => {});
          else { this.unsubscribe = unsubscribe; void this.refresh(true); }
        }).catch(() => { /* The polling fallback remains active. */ });
      }
      void this.refresh();
    }
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) this.dispose();
    };
  }

  private publish(change: Partial<Snapshot>) {
    if (this.disposed) return;
    this.snapshot = { ...this.snapshot, ...change };
    for (const listener of this.listeners) listener(this.snapshot);
  }

  private dispose() {
    if (this.disposed) return;
    this.disposed = true;
    clearInterval(this.poll); clearInterval(this.clock);
    if (this.unsubscribe) void this.unsubscribe().catch(() => {});
    this.locks.clear();
    this.snapshot = { timers: [], ready: false, error: null, now: Date.now(), locked: new Set() };
    this.onDispose();
  }

  refresh(invalidate = false): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (invalidate) {
      this.revision++;
      // A response to a pre-event request may be stale. Queue one follow-up.
      if (this.inFlight) this.queued = true;
    }
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.readLoop().finally(() => {
      this.inFlight = undefined;
      if (this.queued && !this.disposed) {
        // Do not permit new mutations on a known-stale snapshot.
        this.publish({ ready: false });
        void this.refresh();
      }
    });
    return this.inFlight;
  }

  private async readLoop() {
    let reads = 0;
    do {
      reads++;
      this.queued = false;
      const revision = this.revision;
      try {
        const result = await withTimeout(this.hass.callWS<{ response: { timers: Timer[] } }>({
          type: 'call_service', domain: 'device_timer', service: 'list', return_response: true,
        }), LIST_TIMEOUT_MS);
        if (!Array.isArray(result.response.timers)) throw new Error('Invalid timer list');
        if (revision === this.revision) this.publish({ timers: result.response.timers, ready: true, error: null, now: Date.now() });
      } catch (error) {
        if (revision === this.revision) this.publish({ ready: false, error });
      }
    } while (!this.disposed && this.queued && reads < 2);
  }

  async history(): Promise<HistoryEntry[]> {
    const result = await withTimeout(this.hass.callWS<{ response: { entries: HistoryEntry[] } }>({
      type: 'call_service', domain: 'device_timer', service: 'history', return_response: true,
    }), LIST_TIMEOUT_MS);
    if (!Array.isArray(result.response.entries)) throw new Error('Invalid timer history');
    return result.response.entries;
  }

  async mutate(service: Mutation, data: MutationData, acknowledged: () => void): Promise<boolean> {
    const entities = mutationTargets(data);
    if (this.disposed || !this.snapshot.ready || !entities.length || entities.some(entity => this.locks.has(entity))) return false;
    for (const entity of entities) this.locks.add(entity);
    this.publish({ locked: new Set(this.locks) });
    try {
      await withTimeout(this.hass.callWS({ type: 'call_service', domain: 'device_timer', service, service_data: data }), ACTION_TIMEOUT_MS);
      if (!this.disposed) acknowledged();
      return true;
    } finally {
      // Never replay an uncertain mutation. Read the authoritative list.
      await this.refresh(true);
      for (const entity of entities) this.locks.delete(entity);
      this.publish({ locked: new Set(this.locks) });
    }
  }
}
