// Висота звуку (M8, ADR-0021): назви нот, MIDI ↔ Гц, висота ноти табу з капо і флажолетами.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  noteNameToMidi,
  midiToNoteName,
  midiToHz,
  hzToMidi,
  centsFrom,
  notePitch,
  NATURAL_HARMONIC_SEMITONES,
} from '../../src/domain/pitch.js';
import { TUNINGS } from '../../src/domain/tuner.js';

/** @typedef {import('../../src/domain/tab-schema.js').Note} Note */
/** @typedef {import('../../src/domain/tab-schema.js').Technique} Technique */

const STANDARD = [...TUNINGS.standard];

/**
 * @param {number} string
 * @param {number | undefined} fret
 * @param {Technique[]} [techniques]
 * @param {number} [harmonicFret]
 * @returns {Note}
 */
const note = (string, fret, techniques = [], harmonicFret) => ({
  string,
  ...(fret === undefined ? {} : { fret }),
  ...(harmonicFret === undefined ? {} : { harmonicFret }),
  techniques,
});

test('назва ноти → MIDI: опорні точки C4 = 60, A4 = 69, E2 = 40', () => {
  assert.equal(noteNameToMidi('C4'), 60);
  assert.equal(noteNameToMidi('A4'), 69);
  assert.equal(noteNameToMidi('E2'), 40);
  assert.equal(noteNameToMidi('E4'), 64);
});

test('назва ноти → MIDI: дієзи, бемолі й межа октави між B і C', () => {
  assert.equal(noteNameToMidi('Eb2'), 39);
  assert.equal(noteNameToMidi('D#2'), 39);
  assert.equal(noteNameToMidi('Bb3'), 58);
  assert.equal(noteNameToMidi('Cb4'), 59);
  assert.equal(noteNameToMidi('B#3'), 60);
});

test('назва ноти: неправильна — RangeError', () => {
  for (const bad of ['', 'H2', 'E', 'e2', 'Ebb2', 'E10']) assert.throws(() => noteNameToMidi(bad), RangeError, bad);
});

test('MIDI → назва через дієзи і назад', () => {
  assert.equal(midiToNoteName(61), 'C#4');
  assert.equal(midiToNoteName(40), 'E2');
  for (let midi = 24; midi <= 108; midi += 1) assert.equal(noteNameToMidi(midiToNoteName(midi)), midi);
  assert.throws(() => midiToNoteName(60.5), RangeError);
});

test('MIDI ↔ Гц: A4 = 440, E2 ≈ 82.41, інший еталон A4', () => {
  assert.equal(midiToHz(69), 440);
  assert.ok(Math.abs(midiToHz(40) - 82.4069) < 1e-3);
  assert.equal(midiToHz(69, 432), 432);
  assert.ok(Math.abs(hzToMidi(440) - 69) < 1e-12);
  assert.ok(Math.abs(hzToMidi(432, 432) - 69) < 1e-12);
  assert.ok(Math.abs(hzToMidi(midiToHz(45.37)) - 45.37) < 1e-9);
  assert.throws(() => hzToMidi(0), RangeError);
  assert.throws(() => hzToMidi(-1), RangeError);
});

test('центи: на 30 центів вище і нижче', () => {
  assert.ok(Math.abs(centsFrom(60.3, 60) - 30) < 1e-9);
  assert.ok(Math.abs(centsFrom(59.7, 60) + 30) < 1e-9);
});

// Кожна струна окремо: tuning[0] — 1-ша струна (ADR-0016), помилка в індексі зсунула б усі висоти.
const OPEN_STANDARD = { 1: 64, 2: 59, 3: 55, 4: 50, 5: 45, 6: 40 };
for (const [string, midi] of Object.entries(OPEN_STANDARD)) {
  test(`висота: відкрита ${string}-та струна стандартного строю = ${midiToNoteName(midi)}`, () => {
    assert.equal(notePitch({ tuning: STANDARD }, note(Number(string), 0)), midi);
  });
}

test('висота: притиснутий лад додається до строю', () => {
  assert.equal(notePitch({ tuning: STANDARD }, note(6, 5)), noteNameToMidi('A2'));
  assert.equal(notePitch({ tuning: STANDARD }, note(1, 24)), noteNameToMidi('E6'));
});

test('висота: Drop D опускає лише 6-ту струну', () => {
  const dropD = [...TUNINGS['drop-d']];
  assert.equal(notePitch({ tuning: dropD }, note(6, 0)), noteNameToMidi('D2'));
  assert.equal(notePitch({ tuning: dropD }, note(6, 2)), noteNameToMidi('E2'));
  assert.equal(notePitch({ tuning: dropD }, note(5, 0)), noteNameToMidi('A2'));
});

test('висота: стрій на півтону нижче («Гарно так») — бемолі', () => {
  const down = [...TUNINGS['half-step-down']];
  assert.equal(notePitch({ tuning: down }, note(6, 0)), 39);
  assert.equal(notePitch({ tuning: down }, note(1, 1)), 64);
});

test('висота: капо 1 («Adam — Повільно») і 3 («Силуети») піднімають на стільки ж півтонів', () => {
  assert.equal(notePitch({ tuning: STANDARD, capo: 1 }, note(6, 0)), 41);
  assert.equal(notePitch({ tuning: STANDARD, capo: 3 }, note(2, 2)), 59 + 3 + 2);
});

test('висота: заглушена нота (X) — висоти немає', () => {
  assert.equal(notePitch({ tuning: STANDARD }, note(3, undefined, ['mute'])), null);
  assert.equal(notePitch({ tuning: STANDARD }, note(3, 5, ['mute'])), null);
});

test('висота: нота в дужках звучить так само (обов\'язковість — справа M10)', () => {
  assert.equal(notePitch({ tuning: STANDARD }, note(2, 3, ['parenthesized'])), 62);
});

// Штучні флажолети з табів користувачки: <n> — лад, на якому звучить, тобто fret + 12 / 24.
const ARTIFICIAL = [
  { tab: '«Мовчати», вступ', string: 1, fret: 0, harmonicFret: 24, expected: 'E6' },
  { tab: '«Добрий вечір»', string: 1, fret: 1, harmonicFret: 25, expected: 'F6' },
  { tab: '«Добрий вечір»', string: 1, fret: 2, harmonicFret: 26, expected: 'F#6' },
  { tab: '«30 прийомів»', string: 3, fret: 2, harmonicFret: 14, expected: 'A4' },
];
for (const { tab, string, fret, harmonicFret, expected } of ARTIFICIAL) {
  test(`висота: штучний флажолет ${fret} <${harmonicFret}> на ${string}-й струні (${tab}) = ${expected}`, () => {
    const n = note(string, fret, ['artificial-harmonic'], harmonicFret);
    assert.equal(notePitch({ tuning: STANDARD }, n), noteNameToMidi(expected));
  });
}

test('висота: штучний флажолет з капо — капо теж додається', () => {
  // «Adam — Повільно»: капо 1, AH 0 <12>.
  const n = note(1, 0, ['artificial-harmonic'], 12);
  assert.equal(notePitch({ tuning: STANDARD, capo: 1 }, n), 64 + 1 + 12);
});

test('висота: штучний флажолет без ладу <n> — невідома (null), а не притиснутий лад', () => {
  assert.equal(notePitch({ tuning: STANDARD }, note(1, 5, ['artificial-harmonic'])), null);
});

// Натуральні флажолети: кожен лад із таблиці (у табах користувачки — <5>, <7>, <12>).
const NATURAL = [
  { fret: 5, string: 6, expected: 'E4', why: 'дві октави над E2' },
  { fret: 7, string: 6, expected: 'B3', why: 'октава + квінта над E2' },
  { fret: 12, string: 6, expected: 'E3', why: 'октава над E2' },
  { fret: 5, string: 1, expected: 'E6', why: 'дві октави над E4 («Дідько»)' },
  { fret: 7, string: 3, expected: 'D5', why: 'октава + квінта над G3 («Свято»)' },
];
for (const { fret, string, expected, why } of NATURAL) {
  test(`висота: натуральний флажолет <${fret}> на ${string}-й струні = ${expected} (${why}), а не лад ${fret}`, () => {
    const pitch = notePitch({ tuning: STANDARD }, note(string, fret, ['harmonic']));
    assert.equal(pitch, noteNameToMidi(expected));
    assert.notEqual(pitch, fret === 12 ? -1 : notePitch({ tuning: STANDARD }, note(string, fret)));
  });
}

test('висота: таблиця натуральних флажолетів — рівно лади з табів користувачки', () => {
  assert.deepEqual(Object.keys(NATURAL_HARMONIC_SEMITONES).map(Number), [5, 7, 12]);
});

test('висота: зсув натурального флажолета збігається з фізикою (n-та гармоніка, 12·log2 n)', () => {
  for (const [fret, semitones] of Object.entries(NATURAL_HARMONIC_SEMITONES)) {
    // Лад f ділить струну в точці 1 − 2^(−f/12) від порожка; вузол n-ї гармоніки — у 1/n.
    const harmonic = Math.round(1 / (1 - 2 ** (-Number(fret) / 12)));
    assert.equal(semitones, Math.round(12 * Math.log2(harmonic)), `лад ${fret}`);
  }
});

test('висота: натуральний флажолет з капо — зсув від капо', () => {
  assert.equal(notePitch({ tuning: STANDARD, capo: 3 }, note(6, 12, ['harmonic'])), 40 + 3 + 12);
});

test('висота: натуральний флажолет у дужках — та сама висота', () => {
  assert.equal(notePitch({ tuning: STANDARD }, note(6, 12, ['harmonic', 'parenthesized'])), 52);
});

test('висота: натуральний флажолет на ладу, якого немає в таблиці, — null, а не вгадана висота', () => {
  for (const fret of [4, 9, 3]) assert.equal(notePitch({ tuning: STANDARD }, note(6, fret, ['harmonic'])), null, `лад ${fret}`);
});
