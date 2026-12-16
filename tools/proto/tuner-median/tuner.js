// ЗНІМОК tunerStep з медіаною (П4, підбір на tune, research/guitarset.md, розділ 6). Відкинуто (ADR-0031): не використовується застосунком.
// Числа як під час підбору: riseDb 6 (тоді значення LISTEN_TOLERANCES), medianFrames — із сітки.
// Тюнер (spec F12, ADR-0022, ADR-0031): строї, «до якої струни найближче» і згладжування показу. Чисті функції.

import { centsFrom, hzToMidi, midiToHz, noteNameToMidi } from '../../../src/domain/pitch.js';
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
 * Згладжування показу (ADR-0031):
 * - `medianFrames` — показ — медіана висоти останніх стількох кадрів: один хибний кадр (атака, шум) його не
 *   зсуває (research/guitarset.md, розділ 6);
 * - звучну ноту й атаку визначає той самий `trackOnset`, що в «слухаю», з тими самими допусками
 *   (`LISTEN_TOLERANCES`): нота звучить після `minFrames` узгоджених кадрів, пропуск довший за `maxGapMs` її
 *   обриває, а серія на октаву від неї без зростання рівня на `riseDb` — її згасання (`octaveContinuation`).
 */
export const TUNER_SMOOTHING = Object.freeze({
  medianFrames: 5,
  centsTolerance: LISTEN_TOLERANCES.centsTolerance,
  minFrames: LISTEN_TOLERANCES.minFrames,
  maxGapMs: LISTEN_TOLERANCES.maxGapMs,
  riseDb: 6,
});

/**
 * Стан тюнера: `onsets` — стан `trackOnset` (звучна нота, поточна серія, рівень); `recent` — висоти (дробові MIDI,
 * кадри згасання вже згорнуто в октаву звучної ноти) останніх кадрів.
 * @typedef {{ onsets: import('./listening.js').OnsetState, recent: number[] }} TunerState
 */

/** @returns {TunerState} */
export const createTunerState = () => ({ onsets: createOnsetState(), recent: [] });

/**
 * Медіана — завжди висота одного з кадрів (при парній кількості — нижня з двох середніх), а не середнє:
 * середнє G3 і G4 — C#4, нота, якої ніхто не грав.
 * @param {number[]} xs не порожній
 */
function median(xs) {
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)];
}

/**
 * Один кадр детектора → новий стан і показ тюнера.
 * - Пропуск, довший за `maxGapMs`, — нова нота: попередні кадри забуто.
 * - Кадр на октаву від звучної ноти (`trackOnset`), чия серія не почалася з атаки, — згасання цієї ноти
 *   (`octaveContinuation`, те саме правило, що в «слухаю»): висоту згорнуто на октаву до неї.
 * - Перший кадр серії з атакою (рівень зріс на `riseDb`) — новий щипок: попередні кадри забуто, показ одразу
 *   нової ноти. Без атаки кадр іде в медіану як є, і показ зміниться, лише коли таких кадрів більшість.
 * Показ — `tunerReading` медіани останніх `medianFrames` висот.
 * @param {TunerState} state
 * @param {{ hz: number, t: number, rms?: number }} frame `PitchEvent`
 * @param {readonly string[]} tuning
 * @param {number} a4
 * @param {typeof TUNER_SMOOTHING} [options]
 * @returns {{ state: TunerState, reading: ReturnType<typeof tunerReading> & { hz: number } }}
 */
export function tunerStep(state, frame, tuning, a4, options = TUNER_SMOOTHING) {
  const { medianFrames, riseDb, maxGapMs } = options;
  const exact = hzToMidi(frame.hz, a4);
  const midi = Math.round(exact);
  const gap = frame.t - state.onsets.lastT > maxGapMs;
  const sounding = gap ? null : state.onsets.sounding;
  const onsets = trackOnset(state.onsets, frame, { a4, ...options }).state;
  const run = onsets.run?.midi === midi ? onsets.run : null;
  const rise = run ? levelRiseDb(run.before, run.peak) : null;
  /** @type {number[]} */
  let recent;
  if (gap) recent = [exact];
  else if (midi !== sounding && octaveContinuation(sounding, midi, rise, riseDb)) recent = [...state.recent, exact - (midi - /** @type {number} */ (sounding))];
  else if (run?.count === 1 && rise !== null && rise >= riseDb) recent = [exact];
  else recent = [...state.recent, exact];
  recent = recent.slice(-medianFrames);
  const hz = midiToHz(median(recent), a4);
  return { state: { onsets, recent }, reading: { ...tunerReading(hz, tuning, a4), hz } };
}
