// Метроном (M9, spec F7, F8; ADR-0007, ADR-0027). Чисті функції: темп → тривалість долі, сітка кліків,
// які кліки запланувати на найближче вікно, зміна темпу посеред гри.
// Час — секунди годинника AudioContext (`currentTime`), але домен про AudioContext не знає: «зараз» передає сервіс.
//
// Сітка: k-й клік стоїть на `anchor + k × beat`. Час рахується від номера кліку, а не накопиченням
// `t += beat`, тож похибка округлення не накопичується, а пізнє пробудження таймера не зсуває наступних кліків.
//
// Темп впливає лише на кліки й на `bpmPercent` у журналі. Перевірка нот іде за послідовністю (ADR-0006):
// курсор, допуски й точність від темпу не залежать.
import { DEFAULT_TEMPO, DEFAULT_TIME_SIGNATURE } from './difficulty.js';

/** Сповільнення (spec F8): від 50 до 100 % темпу табу, крок 5. */
export const TEMPO_PERCENT = Object.freeze({ min: 50, max: 100, step: 5 });

/**
 * Скільки секунд наперед планувати кліки і як часто будити планувальник (ADR-0007): вікно має бути
 * довшим за найгірше пробудження таймера, інакше клік пропускається (див. research/metronome.md).
 */
export const METRONOME_TIMING = Object.freeze({ horizonS: 0.1, wakeMs: 25 });

/** @param {unknown} p */
export const isTempoPercent = (p) =>
  Number.isInteger(p) && /** @type {number} */ (p) >= TEMPO_PERCENT.min && /** @type {number} */ (p) <= TEMPO_PERCENT.max && /** @type {number} */ (p) % TEMPO_PERCENT.step === 0;

/**
 * Базовий темп пісні: з табу (парсер читає `♩ = 86`), а без нього — той самий типовий, що й у складності.
 * @param {Pick<import('./tab-schema.js').Tab, 'tempo'>} tab
 * @returns {{ bpm: number, assumed: boolean }}
 */
export const baseTempo = (tab) => ({ bpm: tab.tempo ?? DEFAULT_TEMPO, assumed: tab.tempo === undefined });

/**
 * Темп кліків: базовий × відсоток. Темп у четвертних нотах (як `♩ = 86` у PDF).
 * @param {number} baseBpm
 * @param {number} percent
 */
export function effectiveBpm(baseBpm, percent) {
  if (!isTempoPercent(percent)) throw new RangeError(`Темп ${percent} % поза ${TEMPO_PERCENT.min}–${TEMPO_PERCENT.max} з кроком ${TEMPO_PERCENT.step}`);
  if (!(baseBpm > 0)) throw new RangeError(`Базовий темп має бути додатним: ${baseBpm}`);
  return (baseBpm * percent) / 100;
}

/**
 * Тривалість долі в секундах. Доля — знаменник розміру: у 6/8 клік на кожну восьму (6 на такт),
 * а темп у четвертних, тож восьма вдвічі коротша.
 * @param {number} bpm темп у четвертних
 * @param {[number, number]} [timeSignature]
 */
export const beatSeconds = (bpm, [, unit] = DEFAULT_TIME_SIGNATURE) => (60 / bpm) * (4 / unit);

/**
 * Стан метронома:
 * - `anchor` — час кліку з номером 0 від останньої зміни темпу, `beat` — тривалість долі;
 * - `next` — номер наступного ще не запланованого кліку;
 * - `barOffset` — номер долі в такті для кліку 0 (щоб після зміни темпу сильна доля лишилась на місці);
 * - `beatsPerBar` — чисельник розміру.
 * @typedef {{ anchor: number, beat: number, next: number, barOffset: number, beatsPerBar: number }} MetronomeState
 */

/**
 * Клік: `time` — секунди годинника, `accent` — перша доля такту.
 * @typedef {{ time: number, accent: boolean }} Click
 */

/**
 * @param {{ startAt: number, bpm: number, timeSignature?: [number, number] }} options
 * @returns {MetronomeState}
 */
export function createMetronome({ startAt, bpm, timeSignature = DEFAULT_TIME_SIGNATURE }) {
  return { anchor: startAt, beat: beatSeconds(bpm, timeSignature), next: 0, barOffset: 0, beatsPerBar: timeSignature[0] };
}

/** @param {MetronomeState} s @param {number} k */
const clickTime = (s, k) => s.anchor + k * s.beat;

/** @param {MetronomeState} s @param {number} k */
const isAccent = (s, k) => (s.barOffset + k) % s.beatsPerBar === 0;

/**
 * Кліки, які треба запланувати зараз: усі ще не заплановані з часом до `now + horizon`.
 * Кліки, час яких уже минув (таймер спав довше за вікно — наприклад, фонова вкладка), не надолужуються
 * пачкою, а пропускаються: сітка лишається тією самою, наступний клік — на своєму місці.
 * @param {MetronomeState} state
 * @param {number} now секунди годинника
 * @param {number} horizon секунди наперед
 * @returns {{ state: MetronomeState, clicks: Click[], skipped: number }}
 */
export function clicksDue(state, now, horizon) {
  // Номер першого кліку, що ще не минув, — одразу, без перебору (пауза може бути довгою).
  let k = Math.max(state.next, Math.ceil((now - state.anchor) / state.beat));
  const skipped = k - state.next;
  /** @type {Click[]} */
  const clicks = [];
  for (; clickTime(state, k) < now + horizon; k += 1) clicks.push({ time: clickTime(state, k), accent: isAccent(state, k) });
  return { state: { ...state, next: k }, clicks, skipped };
}

/**
 * Новий темп з наступного ще не запланованого кліку: він лишається на своєму місці, далі — нова доля.
 * Такт не збивається: номер долі в такті переходить у `barOffset`. Новий розмір (інша кількість доль
 * у такті) — новий такт з наступного кліку: він сильний (`/code-review` M9).
 * @param {MetronomeState} state
 * @param {number} bpm
 * @param {[number, number]} [timeSignature]
 * @returns {MetronomeState}
 */
export function retime(state, bpm, timeSignature = DEFAULT_TIME_SIGNATURE) {
  const [beatsPerBar] = timeSignature;
  return {
    anchor: clickTime(state, state.next),
    beat: beatSeconds(bpm, timeSignature),
    next: 0,
    barOffset: beatsPerBar === state.beatsPerBar ? (state.barOffset + state.next) % state.beatsPerBar : 0,
    beatsPerBar,
  };
}

// ── Темп спроби для журналу ───────────────────────────────────────────────────────────────────────

/**
 * Що метроном робить зараз: `percent` має сенс, лише коли `running`.
 * @typedef {{ running: boolean, percent: number }} MetronomeStatus
 */

/**
 * Темп одного проходу (ADR-0027): `steady` — метроном працював від початку проходу без вимикання,
 * `percent` — останній темп.
 * @typedef {{ steady: boolean, percent: number | null }} TempoTrack
 */

/** @param {MetronomeStatus} status @returns {TempoTrack} */
export const startTempoTrack = (status) => ({ steady: status.running, percent: status.running ? status.percent : null });

/**
 * Зміна метронома посеред проходу.
 * @param {TempoTrack} track
 * @param {MetronomeStatus} status
 * @returns {TempoTrack}
 */
export const trackTempo = (track, status) => ({ steady: track.steady && status.running, percent: status.running ? status.percent : null });

/**
 * `bpmPercent` для журналу: темп на кінець проходу; `null` — прохід (чи його частина) був без метронома.
 * @param {TempoTrack} track
 */
export const passBpmPercent = (track) => (track.steady ? track.percent : null);
