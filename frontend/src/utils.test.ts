import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDevice, remaining, validMinutes } from './utils.ts';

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
