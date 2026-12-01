// Схема табу — дані в домені (ADR-0012): JSON-сумісна і узгоджена з константами моделі.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TAB_SCHEMA, SCHEMA_VERSION, TECHNIQUES, MAX_FRET, MAX_HARMONIC_FRET, MAX_CAPO, STRING_COUNT } from '../../src/domain/tab-schema.js';

test('схема JSON-сумісна: без функцій, undefined і класів', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(TAB_SCHEMA)), TAB_SCHEMA);
});

test('схема — стандартний JSON Schema 2020-12', () => {
  assert.equal(TAB_SCHEMA.$schema, 'https://json-schema.org/draft/2020-12/schema');
});

test('константи моделі й схема не розходяться', () => {
  assert.deepEqual(TAB_SCHEMA.properties.schemaVersion, { const: SCHEMA_VERSION });
  assert.deepEqual(TAB_SCHEMA.$defs.note.properties.techniques.items.enum, TECHNIQUES);
  assert.equal(TAB_SCHEMA.$defs.note.properties.fret.maximum, MAX_FRET);
  assert.equal(TAB_SCHEMA.$defs.note.properties.harmonicFret.maximum, MAX_HARMONIC_FRET);
  assert.equal(MAX_HARMONIC_FRET, 48);
  assert.equal(TAB_SCHEMA.properties.capo.maximum, MAX_CAPO);
  assert.equal(TAB_SCHEMA.$defs.note.properties.string.maximum, STRING_COUNT);
  assert.equal(TAB_SCHEMA.properties.tuning.minItems, STRING_COUNT);
});

test('схема заморожена до найглибшого рівня', () => {
  assert.ok(Object.isFrozen(TAB_SCHEMA));
  assert.ok(Object.isFrozen(TAB_SCHEMA.$defs.note.properties.fret));
  assert.ok(Object.isFrozen(TAB_SCHEMA.$defs.note.properties.techniques.items.enum));
  assert.throws(() => {
    'use strict';
    /** @type {any} */ (TAB_SCHEMA.properties.tempo).maximum = 300;
  }, TypeError);
});
