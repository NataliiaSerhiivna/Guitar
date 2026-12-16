// Тюнер (M8, ADR-0022): строї і найближча струна.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TUNINGS, TUNER_TOLERANCES, tunerReading, IN_TUNE_CENTS, createTunerState, tunerStep } from '../../src/domain/tuner.js';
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

// ── Згасання на октаву (П4, ADR-0031) ─────────────────────────────────────────────────────────────────

/**
 * Покази тюнера на кадри кожні 21 мс: `[назва ноти | null, рівень дБ, центи?]`.
 * @param {Array<[string | null, number, number?]>} spec
 * @param {Partial<typeof TUNER_TOLERANCES>} [opts]
 */
function readings(spec, opts = {}) {
  let state = createTunerState();
  /** @type {ReturnType<typeof tunerStep>['reading'][]} */
  const out = [];
  spec.forEach(([name, db, cents = 0], i) => {
    if (!name) return;
    const frame = { hz: midiToHz(noteNameToMidi(name) + cents / 100), t: 21 * i, rms: 10 ** (db / 20) };
    const r = tunerStep(state, frame, TUNINGS.standard, 440, { ...TUNER_TOLERANCES, ...opts });
    state = r.state;
    out.push(r.reading);
  });
  return out;
}

test('тюнер (П4): згасання G3, на якому YIN чує G4 (без паузи й атаки), — показ лишається на 3-й струні', () => {
  const r = readings([['G3', -6, -8], ['G3', -12, -8], ['G3', -20, -8], ['G4', -27, -8], ['G4', -27, -8], ['G4', -28, -8], ['G4', -28, -8], ['G4', -29, -8], ['G4', -29, -8]]);
  assert.deepEqual(r.map((x) => x.string), Array(r.length).fill(3));
  // Згорнутий G4 несе ті самі центи, що й G3.
  assert.ok(r.every((x) => Math.abs(x.cents + 8) < 0.01), r.map((x) => x.cents).join());
});

test('тюнер (П4): один перший кадр на октаву нижче (D2, далі D3, open-strings) не стає звучною нотою — 4-та струна', () => {
  // Звучну ноту встановлює trackOnset лише після minFrames узгоджених кадрів; до того — без згортання.
  const r = readings([['D2', -25], ['D3', -25], ['D3', -25], ['D3', -25], ['D3', -25], ['D3', -26], ['D3', -26]]);
  assert.deepEqual(r.slice(2).map((x) => x.string), [4, 4, 4, 4, 4]);
});

test('тюнер (П4): щипок G4 після згасання G3, на якому вже чути G4, — показ 1-ша струна, а не згортання', () => {
  const r = readings([['G3', -6], ['G3', -12], ['G3', -20], ['G4', -27], ['G4', -27], ['G4', -28], ['G4', -6], ['G4', -7]]);
  assert.deepEqual(r.map((x) => x.string), [3, 3, 3, 3, 3, 3, 1, 1]);
});

test('тюнер (П4): справжня атака E4 після G3 — показ одразу на 1-шій струні', () => {
  const r = readings([['G3', -6], ['G3', -12], ['G3', -20], ['E4', -6], ['E4', -7]]);
  assert.deepEqual(r.map((x) => x.string), [3, 3, 3, 1, 1]);
});

test('тюнер (П4): справжня атака на октаву (G3 → G4, рівень зріс) — 1-ша струна, а не згортання', () => {
  const r = readings([['G3', -6], ['G3', -12], ['G3', -20], ['G4', -6], ['G4', -7]]);
  assert.deepEqual(r.map((x) => x.target), ['G3', 'G3', 'G3', 'E4', 'E4']);
});

test('тюнер (П4): після пропуску звучної ноти немає — тихий G4 після тиші показано як є (1-ша струна)', () => {
  const r = readings([['G3', -6], ['G3', -12], ['G3', -20], [null, 0], [null, 0], ['G4', -27], ['G4', -27]]);
  assert.deepEqual(r.map((x) => x.string), [3, 3, 3, 1, 1]);
});

test('тюнер (П4): кадр не на октаву (інша нота) без атаки — показ як є, без згортання', () => {
  const r = readings([['G3', -6], ['G3', -12], ['G3', -20], ['G#3', -21]]);
  assert.equal(r[3].target, 'G3');
  assert.ok(Math.abs(r[3].cents - 100) < 0.01, `${r[3].cents}`);
});

test('тюнер (П4): без рівня (подія без rms) — кадр на октаву не згортається, як до П4', () => {
  let state = createTunerState();
  /** @type {number[]} */
  const strings = [];
  for (const [i, name] of ['G3', 'G4', 'G4', 'G4'].entries()) {
    const r = tunerStep(state, { hz: midiToHz(noteNameToMidi(name)), t: 21 * i }, TUNINGS.standard, 440);
    state = r.state;
    strings.push(r.reading.string);
  }
  assert.deepEqual(strings, [3, 1, 1, 1]);
});
