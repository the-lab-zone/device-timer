import { isDevice, validMinutes } from './utils.ts';

export type Action = 'turn_on' | 'turn_off';
export type State = { state: string; attributes: { friendly_name?: string } };
export type TimerConnection = {
  subscribeEvents<T>(callback: (event: T) => void, eventType: string): Promise<() => Promise<void>>;
};
export type Hass = {
  states: Record<string, State>;
  language: string;
  entities?: Record<string, { area_id?: string | null; device_id?: string | null }>;
  devices?: Record<string, { area_id?: string | null }>;
  areas?: Record<string, { name: string }>;
  user?: { id?: string; is_admin: boolean };
  connection?: TimerConnection;
  callWS<T>(message: Record<string, unknown>): Promise<T>;
};
export type Timer = { entity_id: string; action: Action; execute_at: string; revision: string; paused_seconds?: number; notify?: boolean };
export type HistoryEntry = Timer & { event: 'completed' | 'cancelled' | 'failed' | 'skipped'; occurred_at: string; reason?: string };
export type Config = {
  type?: string; entity?: string; entities?: string[]; title?: string; compact?: boolean;
  show_toggle?: boolean; default_minutes?: number; default_action?: Action;
  presets?: number[]; extend_presets?: number[];
  show_history?: boolean; notify_on_completion?: boolean;
};

export const DEFAULT_MINUTES = 30;
export const DEFAULT_ACTION: Action = 'turn_off';
export const DEFAULT_PRESETS = [5, 15, 30, 60];
export const DEFAULT_EXTEND_PRESETS = [5, 15];
export const MAX_PRESETS = 8;

export function validPresets(value: unknown): value is number[] {
  return Array.isArray(value) && value.length <= MAX_PRESETS &&
    value.every(validMinutes) && new Set(value).size === value.length;
}

export function validateConfig(config: Config, fixed = false): Config {
  if (!config || typeof config !== 'object') throw new Error('Card configuration is required');
  if ((fixed || config.entity !== undefined) && (typeof config.entity !== 'string' || !isDevice(config.entity))) throw new Error('entity must be a light or switch');
  if (config.entities !== undefined && (!Array.isArray(config.entities) || config.entities.some(e => typeof e !== 'string' || !isDevice(e)))) throw new Error('entities must contain light or switch IDs');
  for (const key of ['compact', 'show_toggle', 'show_history', 'notify_on_completion'] as const) {
    if (config[key] !== undefined && typeof config[key] !== 'boolean') throw new Error(key + ' must be a boolean');
  }
  if (config.title !== undefined && typeof config.title !== 'string') throw new Error('title must be a string');
  if (config.show_toggle && (!config.entity || (config.entities && !config.entities.includes(config.entity)))) throw new Error('show_toggle requires an allowed fixed entity');
  if (config.default_minutes !== undefined && !validMinutes(config.default_minutes)) throw new Error('default_minutes must be an integer from 1 to 10080');
  if (config.default_action !== undefined && config.default_action !== 'turn_on' && config.default_action !== 'turn_off') throw new Error('default_action must be turn_on or turn_off');
  for (const key of ['presets', 'extend_presets'] as const) {
    if (config[key] !== undefined && !validPresets(config[key])) throw new Error(key + ' must contain at most 8 unique integers from 1 to 10080');
  }
  // Preserve extra Lovelace options and copy collections supplied by callers.
  return {
    ...config, ...(fixed ? { compact: true } : {}),
    ...(config.entities ? { entities: [...config.entities] } : {}),
    ...(config.presets ? { presets: [...config.presets] } : {}),
    ...(config.extend_presets ? { extend_presets: [...config.extend_presets] } : {}),
  };
}

export function allowed(config: Config, entity: string): boolean {
  return isDevice(entity) && (!config.entity || config.entity === entity) && (!config.entities || config.entities.includes(entity));
}

export function deviceIds(hass?: Hass, extra: string[] = []): string[] {
  return [...new Set([...Object.keys(hass?.states ?? {}), ...extra].filter(isDevice))]
    .sort((a, b) => (hass?.states[a]?.attributes.friendly_name || a).localeCompare(hass?.states[b]?.attributes.friendly_name || b));
}

export function parsePresets(input: string): number[] | undefined {
  if (!input.trim()) return [];
  const parts = input.split(',').map(part => part.trim());
  if (parts.some(part => !/^\d+$/.test(part))) return undefined;
  const values = parts.map(Number);
  return validPresets(values) ? values : undefined;
}

// Entity area overrides its device area. Only caller-supplied, permitted
// device IDs are grouped; an area selection never expands the card scope.
export function areaGroups(hass: Hass | undefined, devices: string[]): { id: string; name: string; entities: string[] }[] {
  const groups = new Map<string, string[]>();
  for (const id of devices) {
    const entry = hass?.entities?.[id];
    const area = entry?.area_id || (entry?.device_id ? hass?.devices?.[entry.device_id]?.area_id : undefined);
    if (area && hass?.areas?.[area]) groups.set(area, [...(groups.get(area) ?? []), id]);
  }
  return [...groups].map(([id, entities]) => ({ id, name: hass!.areas![id].name, entities }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
