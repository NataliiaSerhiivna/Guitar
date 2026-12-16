// Тюнер (spec F12, ADR-0022, ADR-0031): строї, «до якої струни найближче» і згасання на октаву. Чисті функції.

import { centsFrom, hzToMidi, noteNameToMidi } from './pitch.js';
import { createOnsetState, LISTEN_TOLERANCES, levelRiseDb, octaveContinuation, trackOnset } from './listening.js';

/**
 * Строї тюнера: id → висоти струн у порядку `Note.string` (`[0]` — 1-ша, найтонша; ADR-0016).
 * Ті самі строї, які розпізнає парсер PDF; підписи — у UI.
 * @type {Readonly<Record<string, readonly string[]>>}
 */
export const TUNINGS = Object.freeze({
  standard: Object.freeze(['E4', 'B3', 'G3', 'D3', 'A2', 'E2']),
  'half-step-down': Object.freeze(['Eb4', 'Bb3', 'Gb3', 'Db3', 'Ab2', 'Eb2']),
  'drop-d': Object.freeze(['E4', 'B3', 'G3', 'D3', 'A2', 'D2']),
});

/** @typedef {keyof typeof TUNINGS} TuningId */

/**
 * Струна «налаштована», якщо відхилення не більше цього, центів. 5 центів — приблизно межа,
 * яку чує людина на одиночній ноті; точніше гітару однаково не втримає.
 */
export const IN_TUNE_CENTS = 5;

/**
 * Показ тюнера для розпізнаної частоти: найближча струна строю і відхилення від неї.
 * Найближча — за модулем центів, за рівності — товстіша струна (як і без неї: вибір однозначний).
 * @param {number} hz
 * @param {readonly string[]} tuning стрій у порядку струн
 * @param {number} a4
 * @returns {{ string: number, target: string, cents: number, inTune: boolean }}
 */
export function tunerReading(hz, tuning, a4) {
  const midi = hzToMidi(hz, a4);
  let best = { string: 0, target: '', cents: Infinity };
  tuning.forEach((name, i) => {
    const cents = centsFrom(midi, noteNameToMidi(name));
    if (Math.abs(cents) <= Math.abs(best.cents)) best = { string: i + 1, target: name, cents };
  });
  return { ...best, inTune: Math.abs(best.cents) <= IN_TUNE_CENTS };
}

/**
 * Допуски тюнера: ті самі, що в «слухаю» (`LISTEN_TOLERANCES`), але з правилом продовження згасання
 * (`continueDecay`, ADR-0030) і порогом атаки `riseDb` — на скільки децибелів має зрости рівень, щоб нота на
 * октаву від звучної була новою атакою, а не згасанням (ADR-0031; research/guitarset.md, розділ 6).
 */
export const TUNER_TOLERANCES = Object.freeze({ ...LISTEN_TOLERANCES, continueDecay: true, riseDb: 3 });

/**
 * Стан тюнера — стан `trackOnset` (ADR-0031): звучну ноту, атаку і пропуск визначає той самий `trackOnset`,
 * що в «слухаю», з допусками `TUNER_TOLERANCES`. Нота звучить після `minFrames` узгоджених
 * кадрів, пропуск довший за `maxGapMs` її обриває.
 * @typedef {{ onsets: import('./listening.js').OnsetState }} TunerState
 */

/** @returns {TunerState} */
export const createTunerState = () => ({ onsets: createOnsetState() });

/**
 * Один кадр детектора → новий стан і показ тюнера (ADR-0031). Кадр на октаву від звучної ноти, чия серія не
 * почалася з атаки (рівень не зріс на `riseDb`), — згасання цієї ноти (`octaveContinuation`, ADR-0030; G3, на
 * якому YIN чує G4): висоту згорнуто на октаву до неї, і показ лишається на її струні.
 * Решта кадрів — як є (`tunerReading`). Без медіани: на GuitarSet вона запізнювалася на переходах між нотами
 * (research/guitarset.md, розділ 6).
 * @param {TunerState} state
 * @param {{ hz: number, t: number, rms?: number }} frame `PitchEvent`
 * @param {readonly string[]} tuning
 * @param {number} a4
 * @param {Pick<typeof TUNER_TOLERANCES, 'centsTolerance' | 'minFrames' | 'maxGapMs' | 'continueDecay' | 'riseDb'>} [options]
 * @returns {{ state: TunerState, reading: ReturnType<typeof tunerReading> & { hz: number } }}
 */
export function tunerStep(state, frame, tuning, a4, options = TUNER_TOLERANCES) {
  const midi = Math.round(hzToMidi(frame.hz, a4));
  // Звучна нота — після кроку `trackOnset`: пропуск її вже скинув, а новий початок зробив звучною цю ноту.
  const onsets = trackOnset(state.onsets, frame, { a4, ...options }).state;
  const sounding = onsets.sounding;
  const run = onsets.run?.midi === midi ? onsets.run : null;
  const rise = run ? levelRiseDb(run.before, run.peak) : null;
  const folded = midi !== sounding && octaveContinuation(sounding, midi, rise, options.riseDb);
  const hz = folded ? frame.hz * 2 ** ((/** @type {number} */ (sounding) - midi) / 12) : frame.hz;
  return { state: { onsets }, reading: { ...tunerReading(hz, tuning, a4), hz } };
}
