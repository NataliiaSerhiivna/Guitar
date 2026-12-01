// ЗНІМОК першої версії src/domain/listening.js (M10, перший прогін research/listening.md, розділ 2). Не використовується застосунком.
// Режим «слухаю» (M10, spec F6, F10, F11; ADR-0006, ADR-0011, ADR-0015, ADR-0025). Чисті функції:
// - expectedSequence: таб → очікувані події фрагмента (обов'язкові й необов'язкові висоти);
// - trackOnset: потік розпізнаних висот (PitchEvent) → початки нот;
// - match: початок ноти → вердикт і новий стан спроби (курсор «чекає ноту», без часу — ADR-0006);
// - summarize: стан спроби → точність, помилки, найпроблемніші такти.
// Стан незмінний: кожен виклик повертає новий, тож порядок подій задає лише той, хто викликає.
import { hzToMidi, notePitch } from '../../../src/domain/pitch.js';

/** @typedef {import('./tab-schema.js').Tab} Tab */

/**
 * Очікувана подія фрагмента. Висоти — цілі MIDI з `notePitch` (ADR-0021).
 * - `required` — ноти, які треба зіграти (хоча б одну, ADR-0011);
 * - `optional` — ноти в дужках (ADR-0015): зіграна — влучання, пропущена — не помилка;
 * - `polyphonic` — у події ≥ 2 ноти з висотою: перевірка неточна (ADR-0011).
 * @typedef {{ bar: number, event: number, required: number[], optional: number[], polyphonic: boolean }} ExpectedEvent
 */

/**
 * Допуски «слухаю». Значення обрано в docs/research/listening.md (`node tools/match-wav.mjs`), ADR-0025.
 * - `centsTolerance` — кадр далі від найближчої ноти, ніж на стільки центів, не належить жодній ноті;
 * - `minFrames` — скільки кадрів підряд з тією самою нотою роблять початок ноти (коротше — атака чи шум);
 * - `maxGapMs` — пропуск між кадрами, довший за цей, обриває ноту (детектор не шле подій у тиші:
 *   крок кадру ≈ 21–23 мс при 44,1–96 кГц, тож 40 мс — це один пропущений кадр);
 * - `lookahead` — на скільки обов'язкових подій уперед шукати зіграну ноту, перш ніж вважати її зайвою;
 * - `octave` — нота на октаву вище чи нижче за очікувану теж влучання (рахується окремо);
 * - `ringEvents` — ноти скількох останніх влучених подій ще звучать і не вважаються зайвими.
 */
export const LISTEN_TOLERANCES = Object.freeze({
  centsTolerance: 50,
  minFrames: 3,
  maxGapMs: 40,
  lookahead: 2,
  octave: true,
  ringEvents: 2,
});

/** @typedef {typeof LISTEN_TOLERANCES} ListenTolerances */

/**
 * Очікувані події тактів `fromBar…toBar` (включно, `Bar.index`) у порядку на папері (ADR-0024).
 * Події без жодної ноти з висотою (лише `mute` чи невідомий флажолет) не перевіряються і сюди не потрапляють.
 * @param {Pick<Tab, 'tuning' | 'capo' | 'bars'>} tab перевірений таб (ADR-0004)
 * @param {{ fromBar?: number, toBar?: number }} [range]
 * @returns {ExpectedEvent[]}
 */
export function expectedSequence(tab, { fromBar = -Infinity, toBar = Infinity } = {}) {
  return tab.bars
    .filter((bar) => bar.index >= fromBar && bar.index <= toBar)
    .flatMap((bar) =>
      bar.events.flatMap((event) => {
        /** @type {number[]} */
        const required = [];
        /** @type {number[]} */
        const optional = [];
        for (const note of event.notes) {
          const pitch = notePitch(tab, note);
          if (pitch === null) continue;
          (note.techniques.includes('parenthesized') ? optional : required).push(pitch);
        }
        if (!required.length && !optional.length) return [];
        return [{ bar: bar.index, event: event.index, required, optional, polyphonic: required.length + optional.length >= 2 }];
      }),
    );
}

// ── Початки нот ────────────────────────────────────────────────────────────────────────────────────

/**
 * Стан розпізнавання початків: поточна серія кадрів з тією самою нотою.
 * @typedef {{ run: { midi: number, start: number, count: number } | null, lastT: number }} OnsetState
 */

/** @returns {OnsetState} */
export const createOnsetState = () => ({ run: null, lastT: -Infinity });

/**
 * Один кадр детектора → можливо, початок ноти. Початок — коли `minFrames` кадрів підряд (без пропуску,
 * довшого за `maxGapMs`) мають ту саму найближчу ноту в межах `centsTolerance`. Одна серія дає один початок;
 * та сама нота після пропуску (повторний щипок або згасання й новий звук) — новий початок.
 * @param {OnsetState} state
 * @param {{ hz: number, t: number }} frame `PitchEvent` (порт PitchStream)
 * @param {{ a4: number } & Pick<ListenTolerances, 'centsTolerance' | 'minFrames' | 'maxGapMs'>} options
 * @returns {{ state: OnsetState, onset: { midi: number, t: number } | null }}
 */
export function trackOnset(state, frame, { a4, centsTolerance, minFrames, maxGapMs }) {
  const exact = hzToMidi(frame.hz, a4);
  const midi = Math.round(exact);
  const continues = state.run !== null && frame.t - state.lastT <= maxGapMs && state.run.midi === midi;
  if (Math.abs(100 * (exact - midi)) > centsTolerance) return { state: { run: null, lastT: frame.t }, onset: null };
  const run = continues && state.run ? { ...state.run, count: state.run.count + 1 } : { midi, start: frame.t, count: 1 };
  return { state: { run, lastT: frame.t }, onset: run.count === minFrames ? { midi, t: run.start } : null };
}

// ── Порівняння ─────────────────────────────────────────────────────────────────────────────────────

/**
 * Стан події в спробі: `null` — ще не дійшли; `skip` — обов'язкову подію пропущено (помилка);
 * `optional-skip` — пропущено подію лише з нотами в дужках (не помилка).
 * @typedef {'hit' | 'skip' | 'optional-skip' | null} EventStatus
 */

/**
 * Стан спроби. `cursor` — індекс події, на якій стоїть курсор (дорівнює довжині — пройдено все);
 * `octave[i]` — подію влучено нотою на октаву вище чи нижче; `extras` — такт курсора на кожну зайву ноту;
 * `hits` — індекси влучених подій, останні в кінці (для нот, що ще звучать).
 * @typedef {{ cursor: number, statuses: EventStatus[], octave: boolean[], extras: number[], hits: number[] }} Attempt
 */

/**
 * Вердикт на один початок ноти:
 * - `hit` — влучено подію `event`; `skipped` — індекси подій, через які курсор перестрибнув;
 * - `optional` — зіграно ноту в дужках події з обов'язковими нотами: не помилка, курсор стоїть;
 * - `ringing` — нота щойно влучених подій ще звучить (або детектор розбив її на частини): ігнорується;
 * - `extra` — зайва нота в такті `bar` (помилка), курсор стоїть;
 * - `finished` — фрагмент пройдено, нота ні на що не впливає.
 * @typedef {{ kind: 'hit', event: number, octave: boolean, skipped: number[] }
 *   | { kind: 'optional', event: number }
 *   | { kind: 'ringing' }
 *   | { kind: 'extra', bar: number }
 *   | { kind: 'finished' }} Verdict
 */

/**
 * @param {ExpectedEvent[]} expected
 * @returns {Attempt}
 */
export const createAttempt = (expected) => ({
  cursor: 0,
  statuses: expected.map(() => null),
  octave: expected.map(() => false),
  extras: [],
  hits: [],
});

/**
 * Як зіграна нота стосується набору висот: `exact`, `octave` (рівно на 12 півтонів, якщо дозволено) або `null`.
 * @param {number} midi
 * @param {number[]} pitches
 * @param {boolean} octave
 * @returns {'exact' | 'octave' | null}
 */
function relation(midi, pitches, octave) {
  if (pitches.includes(midi)) return 'exact';
  if (octave && pitches.some((p) => Math.abs(p - midi) === 12)) return 'octave';
  return null;
}

/** @param {ExpectedEvent} e */
const isRequired = (e) => e.required.length > 0;

/** Пройдено, коли від курсора далі немає обов'язкових подій. @param {ExpectedEvent[]} expected @param {Attempt} attempt */
export const isFinished = (expected, attempt) => !expected.slice(attempt.cursor).some(isRequired);

/**
 * Індекси подій, у яких шукати зіграну ноту наперед: після курсора, доки не набереться `lookahead`
 * обов'язкових (події лише з нотами в дужках вікно не займають).
 * @param {ExpectedEvent[]} expected
 * @param {number} cursor
 * @param {number} lookahead
 */
function lookaheadWindow(expected, cursor, lookahead) {
  /** @type {number[]} */
  const window = [];
  let required = 0;
  for (let i = cursor + 1; i < expected.length && required < lookahead; i += 1) {
    window.push(i);
    if (isRequired(expected[i])) required += 1;
  }
  return window;
}

/**
 * Чи влучає нота в подію: обов'язкові ноти; ноти в дужках — лише якщо обов'язкових у події немає.
 * @param {ExpectedEvent} e @param {number} midi @param {boolean} octave
 */
const hitRelation = (e, midi, octave) => relation(midi, isRequired(e) ? e.required : e.optional, octave);

/**
 * Правила вердикту по черзі: перше, що повернуло не `null`, вирішує (правило 5 CLAUDE.md).
 * Порядок важливий: спершу подія під курсором (повтор тієї самої ноти в табі — влучання, а не «звучить»),
 * потім ноти, що ще звучать, і лише тоді пошук наперед (інакше відзвук попередньої ноти, яка є і далі
 * в табі, перестрибнув би курсор і дав хибний пропуск).
 * @type {ReadonlyArray<(ctx: { expected: ExpectedEvent[], attempt: Attempt, midi: number, tol: ListenTolerances }) => Verdict | null>}
 */
const RULES = Object.freeze([
  // Подія під курсором.
  ({ expected, attempt, midi, tol }) => {
    const e = expected[attempt.cursor];
    const how = hitRelation(e, midi, tol.octave);
    if (how) return { kind: 'hit', event: attempt.cursor, octave: how === 'octave', skipped: [] };
    return relation(midi, e.optional, tol.octave) ? { kind: 'optional', event: attempt.cursor } : null;
  },
  // Ноти останніх влучених подій ще звучать.
  ({ expected, attempt, midi, tol }) => {
    const ringing = attempt.hits.slice(-tol.ringEvents).flatMap((i) => [...expected[i].required, ...expected[i].optional]);
    return relation(midi, ringing, tol.octave) ? { kind: 'ringing' } : null;
  },
  // Пошук наперед: усе між курсором і влученою подією пропущено.
  ({ expected, attempt, midi, tol }) => {
    for (const i of lookaheadWindow(expected, attempt.cursor, tol.lookahead)) {
      const how = hitRelation(expected[i], midi, tol.octave);
      if (how) return { kind: 'hit', event: i, octave: how === 'octave', skipped: range(attempt.cursor, i) };
    }
    return null;
  },
]);

/** @param {number} from @param {number} to */
const range = (from, to) => Array.from({ length: to - from }, (_, k) => from + k);

/**
 * Зіграна нота → вердикт і новий стан спроби. Курсор рухається лише на влучанні (ADR-0006).
 * @param {ExpectedEvent[]} expected
 * @param {Attempt} attempt
 * @param {number} midi ціле MIDI початку ноти (`trackOnset`)
 * @param {ListenTolerances} [tol]
 * @returns {{ attempt: Attempt, verdict: Verdict }}
 */
export function match(expected, attempt, midi, tol = LISTEN_TOLERANCES) {
  if (isFinished(expected, attempt)) return { attempt, verdict: { kind: 'finished' } };
  const ctx = { expected, attempt, midi, tol };
  /** @type {Verdict} */
  const verdict = RULES.reduce((found, rule) => found ?? rule(ctx), /** @type {Verdict | null} */ (null)) ?? {
    kind: 'extra',
    bar: expected[attempt.cursor].bar,
  };
  if (verdict.kind === 'extra') return { attempt: { ...attempt, extras: [...attempt.extras, verdict.bar] }, verdict };
  if (verdict.kind !== 'hit') return { attempt, verdict };
  const statuses = [...attempt.statuses];
  for (const i of verdict.skipped) statuses[i] = isRequired(expected[i]) ? 'skip' : 'optional-skip';
  statuses[verdict.event] = 'hit';
  const octave = [...attempt.octave];
  octave[verdict.event] = verdict.octave;
  return {
    attempt: { ...attempt, cursor: verdict.event + 1, statuses, octave, hits: [...attempt.hits, verdict.event] },
    verdict,
  };
}

// ── Підсумок ───────────────────────────────────────────────────────────────────────────────────────

/** Скільки найпроблемніших тактів показувати (spec F11). */
export const PROBLEM_BARS_SHOWN = 3;

/**
 * Підсумок спроби (spec F11). Точність = влучені обов'язкові події / усі обов'язкові події фрагмента:
 * недограні (до яких курсор не дійшов) теж знижують точність, але помилками не рахуються.
 * Помилки = пропущені обов'язкові події + зайві ноти. Події лише з нотами в дужках у точність не входять.
 * @typedef {{
 *   required: number, hits: number, octaveHits: number, skipped: number, extras: number, unplayed: number,
 *   mistakes: number, accuracy: number | null, completed: boolean,
 *   problemBars: { bar: number, mistakes: number }[],
 * }} Summary
 * @param {ExpectedEvent[]} expected
 * @param {Attempt} attempt
 * @returns {Summary}
 */
export function summarize(expected, attempt) {
  const required = expected.map((e, i) => ({ e, i })).filter(({ e }) => isRequired(e));
  const count = (/** @type {EventStatus} */ s) => required.filter(({ i }) => attempt.statuses[i] === s).length;
  const hits = count('hit');
  const skipped = count('skip');
  /** @type {Map<number, number>} */
  const perBar = new Map();
  const add = (/** @type {number} */ bar) => perBar.set(bar, (perBar.get(bar) ?? 0) + 1);
  required.filter(({ i }) => attempt.statuses[i] === 'skip').forEach(({ e }) => add(e.bar));
  attempt.extras.forEach(add);
  return {
    required: required.length,
    hits,
    octaveHits: required.filter(({ i }) => attempt.statuses[i] === 'hit' && attempt.octave[i]).length,
    skipped,
    extras: attempt.extras.length,
    unplayed: count(null),
    mistakes: skipped + attempt.extras.length,
    accuracy: required.length ? hits / required.length : null,
    completed: isFinished(expected, attempt),
    problemBars: [...perBar]
      .map(([bar, mistakes]) => ({ bar, mistakes }))
      .sort((a, b) => b.mistakes - a.mistakes || a.bar - b.bar)
      .slice(0, PROBLEM_BARS_SHOWN),
  };
}
