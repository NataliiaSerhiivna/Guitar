// Висота звуку (M8, ADR-0021): назва ноти ↔ MIDI ↔ Гц і висота ноти табу. Чисті функції.
// MIDI тут дробове там, де йдеться про розпізнаний звук (60.3 — до першої октави на 30 центів вище),
// і ціле для нот табу. Еталон висоти — A4 (налаштування, за замовчуванням 440 Гц).

/** @typedef {import('./tab-schema.js').Tab} Tab */
/** @typedef {import('./tab-schema.js').Note} Note */

/** MIDI-номер ноти A4 (ля першої октави). */
export const A4_MIDI = 69;
/** Стандартна висота A4, Гц. */
export const DEFAULT_A4 = 440;

/** Півтони від C до ноти в межах октави. */
const LETTER_SEMITONES = Object.freeze({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 });
/** Знаки альтерації: дієз підвищує, бемоль знижує на півтон. */
const ACCIDENTALS = Object.freeze({ '': 0, '#': 1, b: -1 });
/** Назви півтонів для показу (через дієзи). Стрій показується власними назвами з `tuning`. */
const SHARP_NAMES = Object.freeze(['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']);

/**
 * Назва ноти з октавою (як у `Tab.tuning`: `E2`, `Eb4`, `C#3`) → MIDI. C4 = 60, A4 = 69.
 * Межа октав — між B і C, тож `Cb4` = B3 = 59, `B#3` = C4 = 60.
 * @param {string} name
 * @returns {number}
 */
export function noteNameToMidi(name) {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(name);
  if (!m) throw new RangeError(`Неправильна назва ноти: ${JSON.stringify(name)}`);
  const letter = /** @type {keyof typeof LETTER_SEMITONES} */ (m[1]);
  const accidental = /** @type {keyof typeof ACCIDENTALS} */ (m[2]);
  return 12 * (Number(m[3]) + 1) + LETTER_SEMITONES[letter] + ACCIDENTALS[accidental];
}

/**
 * Ціле MIDI → назва з октавою через дієзи (`61` → `C#4`).
 * @param {number} midi
 */
export function midiToNoteName(midi) {
  if (!Number.isInteger(midi)) throw new RangeError(`MIDI має бути цілим: ${midi}`);
  const pc = ((midi % 12) + 12) % 12;
  return `${SHARP_NAMES[pc]}${Math.floor(midi / 12) - 1}`;
}

/**
 * MIDI (можна дробове) → частота, Гц.
 * @param {number} midi
 * @param {number} [a4]
 */
export const midiToHz = (midi, a4 = DEFAULT_A4) => a4 * 2 ** ((midi - A4_MIDI) / 12);

/**
 * Частота → дробове MIDI.
 * @param {number} hz
 * @param {number} [a4]
 */
export function hzToMidi(hz, a4 = DEFAULT_A4) {
  if (!(hz > 0) || !Number.isFinite(hz)) throw new RangeError(`Частота має бути додатною: ${hz}`);
  return A4_MIDI + 12 * Math.log2(hz / a4);
}

/**
 * Відхилення в центах (сота частка півтону) від цілої ноти: додатне — вище.
 * @param {number} midi дробове MIDI звуку
 * @param {number} target ціле MIDI ноти
 */
export const centsFrom = (midi, target) => 100 * (midi - target);

/**
 * Натуральний флажолет: лад, над яким торкаються струни (`fret` у табі, `<n>` без цифри поруч), →
 * на скільки півтонів вище відкритої струни він звучить. Торкання ділить струну на n рівних частин,
 * і звучить n-та гармоніка: 12 + 12·log2(n/2) півтонів, округлено (ADR-0021).
 * Таблиця містить лади, що трапляються в табах користувачки (13 PDF, `tools/pitch-harmonics.mjs`):
 * 5, 7, 12. Інших ладів тут немає навмисно: невідомий лад дає `null`, а не вгадану висоту.
 * @type {Readonly<Record<number, number>>}
 */
export const NATURAL_HARMONIC_SEMITONES = Object.freeze({
  5: 24, // 1/4 струни — 4-та гармоніка, дві октави
  7: 19, // 1/3 струни — 3-тя гармоніка, октава + квінта
  12: 12, // 1/2 струни — 2-га гармоніка, октава
});

/**
 * Висота ноти табу, ціле MIDI, або `null`, якщо висоти немає чи її не можна визначити.
 * Єдине місце, де читаються `tuning`, `capo`, `fret`, `harmonicFret` для висоти (ADR-0016, ADR-0021):
 * - заглушена нота (`mute`) — `null`: висоти немає;
 * - штучний флажолет — стрій + капо + `harmonicFret`: `<n>` у табі вже означає лад, на якому звучить
 *   флажолет (`fret` + 12 / 19 / 24), а не лад, над яким торкаються;
 * - натуральний флажолет — стрій + капо + зсув із `NATURAL_HARMONIC_SEMITONES`; невідомий лад — `null`;
 * - решта — стрій + капо + `fret`.
 * Таб має бути вже перевірений (ADR-0004): `tuning[note.string - 1]` — стрій цієї струни.
 * @param {Pick<Tab, 'tuning' | 'capo'>} tab
 * @param {Note} note
 * @returns {number | null}
 */
export function notePitch(tab, note) {
  const has = (/** @type {import('./tab-schema.js').Technique} */ t) => note.techniques.includes(t);
  if (has('mute') || note.fret === undefined) return null;
  const open = noteNameToMidi(tab.tuning[note.string - 1]) + (tab.capo ?? 0);
  if (has('artificial-harmonic')) return note.harmonicFret === undefined ? null : open + note.harmonicFret;
  if (has('harmonic')) {
    const offset = NATURAL_HARMONIC_SEMITONES[note.fret];
    return offset === undefined ? null : open + offset;
  }
  return open + note.fret;
}
