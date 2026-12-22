import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateConfig, parsePresets, allowed, DEFAULT_PRESETS } from './config.ts';

test('new options are opt-in and scopes remain backward compatible', () => {
  const original = { entity: 'light.room', entities: ['light.room'], title: 'Room' };
  assert.deepEqual(validateConfig(original, true), { ...original, compact: true });
  assert.equal(validateConfig(original).show_toggle, undefined);
  assert.equal(allowed({ entities: [] }, 'light.room'), false);
  assert.equal(allowed({ entity: 'light.room', entities: ['switch.socket'] }, 'light.room'), false);
  const presets = [2, 10, 20];
  const result = validateConfig({ ...original, presets, extend_presets: [], default_minutes: 10, default_action: 'turn_on', show_toggle: true });
  presets.push(40);
  assert.deepEqual(result.presets, [2, 10, 20]);
  assert.deepEqual(result.extend_presets, []);
  assert.deepEqual(DEFAULT_PRESETS, [5, 15, 30, 60]);
});

test('configuration rejects invalid durations, presets, action, and unsafe toggle scope', () => {
  for (const config of [
    { entity: 'climate.room' }, { show_toggle: true }, { show_toggle: true, entity: 'light.room', entities: [] },
    { show_toggle: 'true' }, { compact: 'false' }, { default_minutes: 0 }, { default_minutes: 1.5 },
    { default_minutes: 10081 }, { default_action: 'toggle' }, { presets: [0] }, { presets: [5, 5] },
    { presets: [1, 2, 3, 4, 5, 6, 7, 8, 9] }, { extend_presets: '5, 10' }, { entities: null },
  ]) assert.throws(() => validateConfig(config as any));
});

test('editor parses presets only as unique bounded integers', () => {
  assert.deepEqual(parsePresets('2, 10, 60'), [2, 10, 60]);
  assert.deepEqual(parsePresets(''), []);
  for (const text of ['1,', '1,1', '1.5', '0', '1e2', '10081', '-5', '5, no']) assert.equal(parsePresets(text), undefined);
});
