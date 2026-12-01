// Налаштування (M8, ADR-0022): правила полів і доповнення збереженого значеннями за замовчуванням.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, settingsErrors, withDefaults, A4_RANGE } from '../../src/domain/settings.js';

test('за замовчуванням: A4 = 440, стандартний стрій (spec F12)', () => {
  assert.deepEqual({ ...DEFAULT_SETTINGS }, { a4: 440, tuningId: 'standard' });
  assert.deepEqual(settingsErrors({ ...DEFAULT_SETTINGS }), []);
});

test('A4: межі включно, поза межами і не число — помилка', () => {
  assert.deepEqual(settingsErrors({ a4: A4_RANGE.min }), []);
  assert.deepEqual(settingsErrors({ a4: A4_RANGE.max }), []);
  assert.deepEqual(settingsErrors({ a4: 441.5 }), []);
  for (const bad of [414.9, 466.1, NaN, Infinity, '440', null]) {
    assert.equal(settingsErrors({ a4: bad }).length, 1, String(bad));
  }
});

test('стрій: лише відомі id', () => {
  assert.deepEqual(settingsErrors({ tuningId: 'drop-d' }), []);
  assert.deepEqual(settingsErrors({ tuningId: 'half-step-down' }), []);
  assert.equal(settingsErrors({ tuningId: 'open-g' }).length, 1);
  assert.equal(settingsErrors({ tuningId: 'toString' }).length, 1);
});

test('усі помилки разом, невідоме поле — теж помилка', () => {
  const errors = settingsErrors({ a4: 1, tuningId: 'x', theme: 'dark' });
  assert.deepEqual(errors.map((e) => e.field), ['a4', 'tuningId', 'theme']);
});

test('withDefaults: нічого не збережено — значення за замовчуванням', () => {
  assert.deepEqual(withDefaults(undefined), { ...DEFAULT_SETTINGS });
  assert.deepEqual(withDefaults(null), { ...DEFAULT_SETTINGS });
});

test('withDefaults: збережене поле береться, відсутнє чи зіпсоване — за замовчуванням', () => {
  assert.deepEqual(withDefaults({ a4: 432 }), { a4: 432, tuningId: 'standard' });
  assert.deepEqual(withDefaults({ a4: 9000, tuningId: 'drop-d' }), { a4: 440, tuningId: 'drop-d' });
  assert.deepEqual(withDefaults({ a4: 442, tuningId: 'drop-d', old: 1 }), { a4: 442, tuningId: 'drop-d' });
});

test('withDefaults: не змінює DEFAULT_SETTINGS', () => {
  const s = withDefaults({});
  s.a4 = 1;
  assert.equal(DEFAULT_SETTINGS.a4, 440);
});
