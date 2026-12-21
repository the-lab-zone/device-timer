export const MAX_MINUTES = 10080;

export function isDevice(entity: string): boolean {
  return /^(light|switch)\.[a-z0-9_]+$(?![\s\S])/.test(entity);
}

export function remaining(executeAt: string, now = Date.now()): string {
  const end = Date.parse(executeAt);
  if (!Number.isFinite(end)) return '—';
  const seconds = Math.max(0, Math.ceil((end - now) / 1000));
  const values = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  return values.map(n => String(n).padStart(2, '0')).join(':');
}

export function validMinutes(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= MAX_MINUTES;
}
