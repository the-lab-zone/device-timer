import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDevice, remaining, validMinutes, RequestTimeout, withTimeout } from './utils.ts';

test('target allowlist', () => {
  assert.equal(isDevice('light.office'), true);
  assert.equal(isDevice('switch.socket'), true);
  assert.equal(isDevice('climate.office'), false);
  assert.equal(isDevice('switch.bad\n'), false);
});
test('countdown clamps expired timers and handles hours', () => {
  const now = Date.parse('2026-01-01T00:00:00Z');
  assert.equal(remaining('2026-01-01T02:30:05Z', now), '02:30:05');
  assert.equal(remaining('2025-12-31T23:59:00Z', now), '00:00:00');
  assert.equal(remaining('invalid', now), '—');
});
test('duration validation', () => {
  assert.equal(validMinutes(30), true);
  for (const n of [0, -1, 0.5, 10081, Infinity, NaN]) assert.equal(validMinutes(n), false);
});
test('bounded request returns the response or propagates its error', async () => {
  assert.equal(await withTimeout(Promise.resolve('ok'), 100), 'ok');
  await assert.rejects(withTimeout(Promise.reject(new Error('service failed')), 100), /service failed/);
});
test('pending request times out and ignores a late acknowledgement', async () => {
  let resolve!: (value: string) => void;
  const pending = new Promise<string>(r => { resolve = r; });
  await assert.rejects(withTimeout(pending, 10), RequestTimeout);
  resolve('late');
  assert.equal(await pending, 'late');
});

test('absolute local date converts to UTC and rejects invalid, past and >7 day times', async () => {
  const { localDeadline, formatSeconds } = await import('./utils.ts');
  const now = new Date('2026-12-22T12:00').getTime();
  assert.equal(localDeadline('2026-12-22T13:00', now), new Date('2026-12-22T13:00').toISOString());
  for (const value of ['', '2026-12-22T11:00', '2026-12-30T12:00', '2026-02-30T13:00', '2026-12-22T13:00Z'])
    assert.equal(localDeadline(value, now), undefined);
  assert.equal(formatSeconds(125), '00:02:05');
});
