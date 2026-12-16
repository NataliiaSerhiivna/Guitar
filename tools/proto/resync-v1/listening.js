// ЗНІМОК src/domain/listening.js з повторною прив'язкою курсора (П5, В1, resyncRun) — відхилено виміром (ADR-0032).
// Лише для tools/proto/resync-v1/eval.mjs і test/tools/resync-v1.test.js: таблиці research/guitarset.md, розділ 8,
// не залежать від майбутніх змін домену (правило 10). Застосунок цього файлу не використовує.
// Режим «слухаю» (M10, spec F6, F10, F11; ADR-0006, ADR-0011, ADR-0015, ADR-0025). Чисті функції:
// - expectedSequence: таб → очікувані події фрагмента (обов'язкові й необов'язкові висоти);
// - trackOnset: потік розпізнаних висот (PitchEvent) → початки нот;
// - match: початок ноти → вердикт і новий стан спроби (курсор «чекає ноту», без часу — ADR-0006; повторна
//   прив'язка загубленого курсора за серією нот — ADR-0032);
// - summarize: стан спроби → точність, помилки, найпроблемніші такти;
// - nextPass: новий прохід фрагмента при зацикленні (M9).
// Стан незмінний: кожен виклик повертає новий, тож порядок подій задає лише той, хто викликає.
import { hzToMidi, notePitch } from '../../../src/domain/pitch.js';

/** @typedef {import('../../../src/domain/tab-schema.js').Tab} Tab */

/**
 * Очікувана подія фрагмента. Висоти — цілі MIDI з `notePitch` (ADR-0021).
 * - `required` — ноти, які треба зіграти (хоча б одну, ADR-0011);
 * - `optional` — ноти в дужках (ADR-0015): зіграна — влучання, пропущена — не помилка;
 * - `polyphonic` — ≥ 2 ноти, якими влучають подію (обов'язкові, а якщо їх немає — у дужках): перевірка неточна
 *   (ADR-0011). Обов'язкова нота з продовженням ліги поруч — не акорд: перевіряється одна нота.
 * @typedef {{ bar: number, event: number, required: number[], optional: number[], polyphonic: boolean }} ExpectedEvent
 */

/**
 * Допуски «слухаю». Значення обрано в docs/research/listening.md (`node tools/match-wav.mjs`), ADR-0025.
 * - `centsTolerance` — кадр далі від найближчої ноти, ніж на стільки центів, не належить жодній ноті;
 * - `minFrames` — скільки кадрів підряд з тією самою нотою роблять початок ноти (коротше — атака чи шум);
 * - `maxGapMs` — пропуск між кадрами, довший за цей, обриває ноту (детектор не шле подій у тиші:
 *   крок кадру ≈ 21–23 мс при 44,1–96 кГц, тож 40 мс — це один пропущений кадр);
 * - `lookahead` — на скільки обов'язкових подій уперед шукати зіграну ноту, перш ніж вважати її зайвою;
 * - `octaves` — на скільки октав (0, 1, 2) зіграна нота може відрізнятися від очікуваної й усе одно бути
 *   влучанням (рахується окремо): детектор на справжній гітарі помиляється на 1–2 октави (research);
 * - `ringEvents` — ноти скількох останніх влучених подій ще звучать і не вважаються зайвими;
 * - `continueDecay` — правило продовження згасання (`octaveContinuation`, ADR-0030) у `trackOnset`. У «слухаю»
 *   вимкнено: на GuitarSet `check` воно прибирало справжні тихі повтори тієї самої ноти, і влучань ставало менше
 *   (research/guitarset.md, розділ 6). Вмикає його тюнер (`TUNER_TOLERANCES`, ADR-0031) разом із порогом `riseDb`;
 * - `resyncRun` — повторна прив'язка курсора (ADR-0032): скільки останніх почутих висот (сусідні однакові злито)
 *   мають збігтися з групами табу поспіль (сусідні події з тим самим набором нот злито), щоб курсор перескочив
 *   за вікно `lookahead`. 0 — без прив'язки. Обрано з {3, 4} на GuitarSet `tune` (research/guitarset.md, розділ 8).
 */
export const LISTEN_TOLERANCES = Object.freeze({
  centsTolerance: 50,
  minFrames: 3,
  maxGapMs: 40,
  lookahead: 3,
  octaves: 2,
  ringEvents: 1,
  continueDecay: false,
  resyncRun: 3,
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
        return [{ bar: bar.index, event: event.index, required, optional, polyphonic: (required.length ? required : optional).length >= 2 }];
      }),
    );
}

// ── Початки нот ────────────────────────────────────────────────────────────────────────────────────

/**
 * Наскільки рівень зріс, дБ: від рівня кадру перед серією до найгучнішого кадру серії. `null`, якщо рівня
 * немає (подія без `rms`) — тоді зростання невідоме.
 * @param {number | undefined} before
 * @param {number | undefined} peak
 * @returns {number | null}
 */
export function levelRiseDb(before, peak) {
  if (!(typeof before === 'number' && before > 0 && typeof peak === 'number' && peak > 0)) return null;
  return 20 * Math.log10(peak / before);
}

/**
 * Чи нова висота — продовження звучної ноти, а не новий початок (ADR-0030). Так, якщо одночасно:
 * - звучна нота є (від її початку не було пропуску, довшого за `maxGapMs`, — це стежить той, хто викликає);
 * - нова висота — та сама нота або рівно на октаву від неї (на згасанні YIN бачить 2-гу гармоніку: G3 → G4,
 *   research/pitch.md, розділ 4), а потім може повернутися;
 * - рівень не зріс на `riseDb` чи більше: нова атака (щипок) завжди гучніша за згасання.
 * Без рівня (`rise` — `null`) — не продовження: поводимося, як до П4.
 * Те саме правило бере тюнер (`tunerStep`), щоб октава оброблялася однаково.
 * @param {number | null} soundingMidi звучна нота або `null`
 * @param {number} midi нова висота, ціле MIDI
 * @param {number | null} rise зростання рівня, дБ (`levelRiseDb`)
 * @param {number} riseDb поріг атаки
 */
export function octaveContinuation(soundingMidi, midi, rise, riseDb) {
  if (soundingMidi === null || rise === null || rise >= riseDb) return false;
  const jump = Math.abs(midi - soundingMidi);
  return jump === 0 || jump === 12;
}

/**
 * Стан розпізнавання початків:
 * - `run` — поточна серія кадрів з тією самою нотою; `before` — рівень кадру перед серією, `peak` — найгучніший
 *   з перших `minFrames` кадрів серії; `quiet` — серію визнано продовженням звучної ноти (початку не дала);
 * - `sounding` — нота останнього початку, доки немає пропуску (продовження на октаву її не змінює);
 * - `lastT`, `lastRms` — час і рівень останнього кадру.
 * @typedef {{
 *   run: { midi: number, start: number, count: number, before: number | undefined, peak: number | undefined, quiet: boolean } | null,
 *   sounding: number | null,
 *   lastT: number,
 *   lastRms: number | undefined,
 * }} OnsetState
 */

/** @returns {OnsetState} */
export const createOnsetState = () => ({ run: null, sounding: null, lastT: -Infinity, lastRms: undefined });

/** @param {number | undefined} a @param {number | undefined} b */
const louder = (a, b) => (typeof a === 'number' && typeof b === 'number' ? Math.max(a, b) : undefined);

/**
 * Один кадр детектора → можливо, початок ноти. Початок — коли `minFrames` кадрів підряд (без пропуску,
 * довшого за `maxGapMs`) мають ту саму найближчу ноту в межах `centsTolerance`. Одна серія дає один початок;
 * та сама нота після пропуску (повторний щипок або згасання й новий звук) — новий початок.
 * Виняток (ADR-0030), лише з `continueDecay` (тюнер; у «слухаю» вимкнено): серія тієї самої ноти, що звучить, або ноти на октаву від неї без пропуску і без
 * зростання рівня на `riseDb` — продовження звучної ноти (згасання), а не початок. Така серія не ковтає справжньої
 * атаки: кадр, гучніший за попередній на `riseDb`, починає нову серію (на згасанні G3 YIN чує G4, і щипок G4 без
 * паузи — та сама нота; перевірка в браузері П4, такт 1 The Last of Us).
 * @param {OnsetState} state
 * @param {{ hz: number, t: number, rms?: number }} frame `PitchEvent` (порт PitchStream)
 * @param {{ a4: number, riseDb?: number } & Pick<ListenTolerances, 'centsTolerance' | 'minFrames' | 'maxGapMs' | 'continueDecay'>} options
 *   `riseDb` — поріг атаки, дБ; потрібен лише з `continueDecay` (без нього правило не діє: будь-яка серія — атака)
 * @returns {{ state: OnsetState, onset: { midi: number, t: number } | null }}
 */
export function trackOnset(state, frame, { a4, centsTolerance, minFrames, maxGapMs, continueDecay, riseDb = -Infinity }) {
  const exact = hzToMidi(frame.hz, a4);
  const midi = Math.round(exact);
  const gap = frame.t - state.lastT > maxGapMs;
  const sounding = gap ? null : state.sounding;
  const base = { sounding, lastT: frame.t, lastRms: frame.rms };
  if (Math.abs(100 * (exact - midi)) > centsTolerance) return { state: { ...base, run: null }, onset: null };
  const reattack = continueDecay && state.run?.quiet === true && (levelRiseDb(state.lastRms, frame.rms) ?? -Infinity) >= riseDb;
  const continues = !gap && !reattack && state.run !== null && state.run.midi === midi;
  const run =
    continues && state.run
      ? { ...state.run, count: state.run.count + 1, peak: state.run.count < minFrames ? louder(state.run.peak, frame.rms) : state.run.peak }
      : { midi, start: frame.t, count: 1, before: gap ? undefined : state.lastRms, peak: frame.rms, quiet: false };
  if (run.count !== minFrames) return { state: { ...base, run }, onset: null };
  if (continueDecay && octaveContinuation(sounding, midi, levelRiseDb(run.before, run.peak), riseDb)) return { state: { ...base, run: { ...run, quiet: true } }, onset: null };
  return { state: { ...base, run, sounding: midi }, onset: { midi, t: run.start } };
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
 * `hits` — індекси влучених подій, останні в кінці (для нот, що ще звучать);
 * `recent` — останні почуті висоти, сусідні однакові злито (не більше `resyncRun`, ADR-0032); `mark` — скільки зайвих
 * нот було до першого початку цієї висоти: після прив'язки зайві від цих початків знімаються.
 * @typedef {{ cursor: number, statuses: EventStatus[], octave: boolean[], extras: number[], hits: number[], recent: { midi: number, mark: number }[] }} Attempt
 */

/**
 * Вердикт на один початок ноти:
 * - `hit` — влучено подію `event`; `skipped` — індекси подій, через які курсор перестрибнув; `resync` — лише
 *   після повторної прив'язки (ADR-0032): решта влучених нею подій (групи серії до останньої);
 * - `optional` — зіграно ноту в дужках події з обов'язковими нотами: не помилка, курсор стоїть;
 * - `ringing` — нота щойно влучених подій ще звучить (або детектор розбив її на частини): ігнорується;
 * - `extra` — зайва нота в такті `bar` (помилка), курсор стоїть;
 * - `finished` — фрагмент пройдено, нота ні на що не впливає.
 * @typedef {{ kind: 'hit', event: number, octave: boolean, skipped: number[], resync?: number[] }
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
  recent: [],
});

/**
 * Новий прохід того самого фрагмента при зацикленні (M9, ADR-0027): курсор на початку, стани скинуто,
 * але останні влучені події лишаються в `hits` як «ще звучить» — інакше відзвук останньої ноти фрагмента
 * став би зайвою нотою на початку нового проходу. У підсумок `hits` не входять (лише `statuses`).
 * @param {ExpectedEvent[]} expected
 * @param {Attempt} attempt завершений прохід
 * @param {ListenTolerances} [tol]
 * @returns {Attempt}
 */
export function nextPass(expected, attempt, tol = LISTEN_TOLERANCES) {
  return { ...createAttempt(expected), hits: ringingHits(attempt, tol) };
}

/**
 * Збіг зіграної ноти з однією висотою: точний — та сама нота; октавний — та сама нота через 1…`octaves` октав.
 * @type {Readonly<Record<'exact' | 'octave', (midi: number, pitch: number, octaves: number) => boolean>>}
 */
const SAME = Object.freeze({
  exact: (midi, pitch) => midi === pitch,
  octave: (midi, pitch, octaves) => midi !== pitch && (midi - pitch) % 12 === 0 && Math.abs(midi - pitch) <= 12 * octaves,
});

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

/** Ноти, якими влучають подію: обов'язкові; ноти в дужках — лише якщо обов'язкових у події немає. @param {ExpectedEvent} e */
const targets = (e) => (isRequired(e) ? e.required : e.optional);

/**
 * Де шукати зіграну ноту, по черзі (правило 5 CLAUDE.md). Кожне місце повертає вердикт або `null`.
 * Пошук іде двома проходами: спершу точний збіг у всіх місцях, потім октавний. Точний збіг — сильніший
 * доказ: D3, що є в наступній події, не мусить зникати як «відзвук» щойно влученої D4 (research/listening.md).
 * У межах проходу: подія під курсором (повтор тієї самої ноти в табі — влучання, а не «звучить»),
 * потім ноти, що ще звучать, потім пошук наперед (інакше відзвук попередньої ноти, яка є і далі
 * в табі, перестрибнув би курсор і дав хибний пропуск), і лише тоді нота в дужках події під курсором.
 * `run` — останні почуті висоти з цією нотою, сусідні однакові злито (для повторної прив'язки).
 * @type {ReadonlyArray<(ctx: { expected: ExpectedEvent[], attempt: Attempt, same: (pitch: number) => boolean, tol: ListenTolerances, how: 'exact' | 'octave', run: number[] }) => Verdict | null>}
 */
/**
 * Останні `ringEvents` влучених подій — ті, що ще можуть звучати. `slice(-0)` дав би весь масив,
 * тож 0 обробляється окремо: «нічого не звучить».
 * @param {Attempt} attempt @param {ListenTolerances} tol
 */
function ringingHits(attempt, tol) {
  return tol.ringEvents > 0 ? attempt.hits.slice(-tol.ringEvents) : [];
}

/**
 * Таб для повторної прив'язки: сусідні події з тим самим набором нот, якими їх влучають, — одна група
 * (повтор без паузи `trackOnset` дає одним початком, ADR-0025). `from`…`to` — індекси подій групи.
 * @param {ExpectedEvent[]} expected
 * @returns {{ from: number, to: number, notes: number[] }[]}
 */
function resyncGroups(expected) {
  /** @type {{ from: number, to: number, notes: number[], key: string }[]} */
  const groups = [];
  expected.forEach((e, i) => {
    const key = [...targets(e)].sort((a, b) => a - b).join(',');
    const last = groups.at(-1);
    if (last && last.key === key) last.to = i;
    else groups.push({ from: i, to: i, notes: targets(e), key });
  });
  return groups;
}

/**
 * Повторна прив'язка (ADR-0032): серія `run` (останні почуті висоти, сусідні однакові злито) збігається точно з
 * групами табу поспіль. З усіх збігів — найближчий до курсора в будь-який бік (кінець серії — від останньої
 * влученої події); за рівної відстані — той, що позаду. Перескок — лише коли найближчий збіг закінчується за вікном
 * `lookahead`: позаду чи у вікні працюють звичайні місця (повтор уже зіграної фрази не кидає курсор уперед).
 * @param {ExpectedEvent[]} expected @param {number} cursor @param {number[]} run @param {number} lookahead
 * @returns {Verdict | null}
 */
function resyncVerdict(expected, cursor, run, lookahead) {
  const groups = resyncGroups(expected);
  /** @type {{ start: number, end: number, d: number } | null} */
  let best = null;
  for (let g = 0; g + run.length <= groups.length; g += 1) {
    if (!run.every((midi, q) => groups[g + q].notes.includes(midi))) continue;
    const end = groups[g + run.length - 1].to;
    const d = Math.abs(end - (cursor - 1));
    if (!best || d < best.d) best = { start: g, end, d };
  }
  const limit = lookaheadWindow(expected, cursor, lookahead).at(-1) ?? cursor;
  if (!best || best.end <= limit) return null;
  const matched = groups.slice(best.start, best.start + run.length).flatMap((gr) => range(gr.from, gr.to + 1)).filter((i) => i >= cursor);
  return { kind: 'hit', event: best.end, octave: false, skipped: range(cursor, matched[0]), resync: matched.filter((i) => i !== best?.end) };
}

/**
 * Останні почуті висоти з новою нотою: та сама, що остання, — та сама група (позначка лишається), інакше нова група
 * в кінці; не більше `size` груп.
 * @param {Attempt['recent']} recent @param {number} midi @param {number} extras скільки зайвих зараз @param {number} size
 */
function withRecent(recent, midi, extras, size) {
  if (size <= 0) return [];
  if (recent.at(-1)?.midi === midi) return recent;
  return [...recent, { midi, mark: extras }].slice(-size);
}

const PLACES = Object.freeze([
  // Повторна прив'язка (ADR-0032): лише в точному проході й лише коли серія повна. Першою: серія з кількох нот —
  // сильніший доказ, ніж одна нота у вікні, а в синхроні найближчий збіг серії — позаду курсора, і рядок мовчить.
  ({ expected, attempt, tol, how, run }) =>
    how === 'exact' && tol.resyncRun > 0 && run.length === tol.resyncRun ? resyncVerdict(expected, attempt.cursor, run, tol.lookahead) : null,
  // Подія під курсором.
  ({ expected, attempt, same, how }) =>
    targets(expected[attempt.cursor]).some(same) ? { kind: 'hit', event: attempt.cursor, octave: how === 'octave', skipped: [] } : null,
  // Ноти останніх влучених подій ще звучать.
  ({ expected, attempt, same, tol }) =>
    ringingHits(attempt, tol).some((i) => [...expected[i].required, ...expected[i].optional].some(same)) ? { kind: 'ringing' } : null,
  // Пошук наперед: усе між курсором і влученою подією пропущено.
  ({ expected, attempt, same, tol, how }) => {
    const i = lookaheadWindow(expected, attempt.cursor, tol.lookahead).find((k) => targets(expected[k]).some(same));
    return i === undefined ? null : { kind: 'hit', event: i, octave: how === 'octave', skipped: range(attempt.cursor, i) };
  },
  // Нота в дужках події з обов'язковими нотами — нейтральна, курсор стоїть. Останньою: продовження ліги
  // часто має ту саму висоту, що й наступна нота, і тоді це влучання наступної події, а не нота в дужках.
  ({ expected, attempt, same }) => (expected[attempt.cursor].optional.some(same) ? { kind: 'optional', event: attempt.cursor } : null),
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
  const recent = withRecent(attempt.recent, midi, attempt.extras.length, tol.resyncRun);
  const run = recent.map((r) => r.midi);
  /** @type {Verdict | null} */
  let found = null;
  for (const how of /** @type {const} */ (['exact', 'octave'])) {
    const ctx = { expected, attempt, tol, how, run, same: (/** @type {number} */ pitch) => SAME[how](midi, pitch, tol.octaves) };
    found = PLACES.reduce((v, place) => v ?? place(ctx), found);
  }
  /** @type {Verdict} */
  const verdict = found ?? { kind: 'extra', bar: expected[attempt.cursor].bar };
  if (verdict.kind === 'extra') return { attempt: { ...attempt, recent, extras: [...attempt.extras, verdict.bar] }, verdict };
  if (verdict.kind !== 'hit') return { attempt: { ...attempt, recent }, verdict };
  const hit = [...(verdict.resync ?? []), verdict.event];
  const statuses = [...attempt.statuses];
  for (const i of verdict.skipped) statuses[i] = isRequired(expected[i]) ? 'skip' : 'optional-skip';
  const octave = [...attempt.octave];
  for (const i of hit) {
    statuses[i] = 'hit';
    octave[i] = verdict.octave;
  }
  // Після прив'язки зайві ноти, які дали початки серії, — правильні ноти: знімаються (ADR-0032).
  const extras = verdict.resync ? attempt.extras.slice(0, recent[0].mark) : attempt.extras;
  return {
    attempt: { ...attempt, cursor: verdict.event + 1, statuses, octave, extras, recent, hits: [...attempt.hits, ...hit] },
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
