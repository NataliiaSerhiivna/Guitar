// Оцінка «слухаю» для research/listening.md (tools/lib/listen-eval.mjs): штучні помилки на синтетичній грі.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mutationSensitivity, onsetsFromFrames, runAttempt } from '../../tools/lib/listen-eval.mjs';
import { expectedSequence, LISTEN_TOLERANCES } from '../../src/domain/listening.js';
import { midiToHz, noteNameToMidi } from '../../src/domain/pitch.js';

const m = noteNameToMidi;
// E4 F4 G4 A4 B4 на 1-й струні.
const TAB = {
  tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'],
  bars: [{ index: 1, events: [0, 1, 3, 5, 7].map((fret, index) => ({ index, notes: [{ string: 1, fret, techniques: [] }] })) }],
};
const EXPECTED = expectedSequence(TAB);

test('onsetsFromFrames: кадри без висоти пропущено, як у застосунку; ноти — у порядку гри', () => {
  const frames = ['E4', 'E4', 'E4', null, 'G4', 'G4', 'G4'].map((n, i) => ({ t: 21 * i, pitch: n ? { hz: midiToHz(m(n)) } : null }));
  assert.deepEqual(onsetsFromFrames(frames, { a4: 440, ...LISTEN_TOLERANCES }).map((o) => o.midi), [m('E4'), m('G4')]);
});

test('чиста гра — 100 %; кожну штучну помилку знайдено', () => {
  const onsets = EXPECTED.map((e, i) => ({ midi: e.required[0], t: i }));
  assert.equal(runAttempt(EXPECTED, onsets, LISTEN_TOLERANCES).summary.accuracy, 1);
  const s = mutationSensitivity(EXPECTED, onsets, LISTEN_TOLERANCES);
  assert.equal(s.targets, 5);
  assert.deepEqual([s.missing.found, s.wrong.found], [5, 5]);
});

test('нота, розбита детектором на частини: «не зіграно» прибирає всі частини (fragments), --hit-only — лише першу', () => {
  // F4 тричі поспіль — одна нота, яку детектор розбив; друга й третя частини — `ringing`.
  const onsets = ['E4', 'F4', 'F4', 'F4', 'G4', 'A4', 'B4'].map((n, t) => ({ midi: m(n), t }));
  const full = mutationSensitivity(EXPECTED, onsets, LISTEN_TOLERANCES);
  const hitOnly = mutationSensitivity(EXPECTED, onsets, LISTEN_TOLERANCES, { fragments: false });
  assert.equal(full.missing.found, 5);
  assert.equal(hitOnly.missing.found, 4);
});
