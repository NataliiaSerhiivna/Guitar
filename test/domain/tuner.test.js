// Тюнер (M8, ADR-0022): строї і найближча струна.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TUNINGS, tunerReading, IN_TUNE_CENTS } from '../../src/domain/tuner.js';
import { midiToHz, noteNameToMidi } from '../../src/domain/pitch.js';

test('строї: три строї з парсера, кожен — 6 нот у порядку струн (1-ша — найвища)', () => {
  assert.deepEqual(Object.keys(TUNINGS), ['standard', 'half-step-down', 'drop-d']);
  for (const [id, tuning] of Object.entries(TUNINGS)) {
    assert.equal(tuning.length, 6, id);
    const midis = tuning.map(noteNameToMidi);
    for (let i = 1; i < 6; i += 1) assert.ok(midis[i] < midis[i - 1], `${id}: струна ${i + 1} не нижча за ${i}`);
  }
});

test('строї: Drop D відрізняється від стандартного лише 6-ю струною, Eb — усіма на півтон', () => {
  const std = TUNINGS.standard.map(noteNameToMidi);
  assert.deepEqual(TUNINGS['drop-d'].map(noteNameToMidi), [...std.slice(0, 5), std[5] - 2]);
  assert.deepEqual(TUNINGS['half-step-down'].map(noteNameToMidi), std.map((m) => m - 1));
});

for (const [id, tuning] of Object.entries(TUNINGS)) {
  tuning.forEach((name, i) => {
    test(`тюнер (${id}): точна ${name} → ${i + 1}-та струна, 0 центів, налаштовано`, () => {
      const r = tunerReading(midiToHz(noteNameToMidi(name)), tuning, 440);
      assert.equal(r.string, i + 1);
      assert.equal(r.target, name);
      assert.ok(Math.abs(r.cents) < 1e-9);
      assert.equal(r.inTune, true);
    });
  });
}

test('тюнер: на 30 центів нижче A2 — 5-та струна, −30, не налаштовано', () => {
  const r = tunerReading(midiToHz(45 - 0.3), TUNINGS.standard, 440);
  assert.equal(r.string, 5);
  assert.ok(Math.abs(r.cents + 30) < 1e-9);
  assert.equal(r.inTune, false);
});

test(`тюнер: межа «налаштовано» — ±${IN_TUNE_CENTS} центів включно`, () => {
  assert.equal(tunerReading(midiToHz(64 + IN_TUNE_CENTS / 100 - 1e-9), TUNINGS.standard, 440).inTune, true);
  assert.equal(tunerReading(midiToHz(64 - IN_TUNE_CENTS / 100 - 0.001), TUNINGS.standard, 440).inTune, false);
});

test('тюнер: у Drop D E2 — 6-та струна на 200 центів вище D2', () => {
  const r = tunerReading(midiToHz(40), TUNINGS['drop-d'], 440);
  assert.equal(r.string, 6);
  assert.ok(Math.abs(r.cents - 200) < 1e-9);
});

test('тюнер: A4 = 432 зсуває еталон — 108 Гц це рівно A2, а при 440 — на 32 центи нижче', () => {
  const at432 = tunerReading(432 / 4, TUNINGS.standard, 432);
  assert.equal(at432.string, 5);
  assert.ok(Math.abs(at432.cents) < 1e-9);
  const at440 = tunerReading(432 / 4, TUNINGS.standard, 440);
  assert.ok(Math.abs(at440.cents + 31.77) < 0.01, String(at440.cents));
});

test('тюнер: звук між струнами — до ближчої за центами', () => {
  // C3 (48): до A2 (45) 300 центів, до D3 (50) 200 — ближча 4-та.
  assert.equal(tunerReading(midiToHz(48), TUNINGS.standard, 440).string, 4);
});
