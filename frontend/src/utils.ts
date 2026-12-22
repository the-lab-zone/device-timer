export const MAX_MINUTES = 10080;
export const LIST_TIMEOUT_MS = 8000;
export const ACTION_TIMEOUT_MS = 15000;

export class RequestTimeout extends Error {}

// Do not retry a mutation: a lost response does not mean the server failed.
export async function withTimeout<T>(request: Promise<T>, ms: number): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new RequestTimeout('Request timed out')), ms);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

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
