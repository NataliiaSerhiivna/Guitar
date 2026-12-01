// Тюнер (spec F12, ADR-0022): строї і «до якої струни найближче». Чисті функції.

import { centsFrom, hzToMidi, noteNameToMidi } from './pitch.js';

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
