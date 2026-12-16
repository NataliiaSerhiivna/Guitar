// П5: як курсор `match` втрачає синхронізацію з грою (docs/research/guitarset.md, розділ 7).
// Чисті функції: на вході — очікувана послідовність, час кожної події з анотації, початки нот і доменний `match`.
// Використовують tools/guitarset-eval.mjs (команда `sync`) і test/tools/cursor-sync.test.js.
import { createAttempt, match } from '../../src/domain/listening.js';

/**
 * Реалізація `match`: за замовчуванням — домен застосунку; відхилений варіант П5 передає свій знімок
 * (tools/proto/resync-v1/eval.mjs).
 * @typedef {{ createAttempt: typeof createAttempt, match: typeof match }} MatchImpl
 */
const DOMAIN = Object.freeze({ createAttempt, match });

/**
 * Початок ноти належить події анотації, якщо почався не раніше ніж за стільки мілісекунд до неї
 * (та сама межа, що «справжня нота» в `onsets`, research/guitarset.md, 6в).
 */
export const TRUTH_SLACK_MS = 80;

/**
 * @typedef {import('../../src/domain/listening.js').ExpectedEvent} ExpectedEvent
 * @typedef {import('../../src/domain/listening.js').Verdict} Verdict
 * @typedef {{ midi: number, t: number }} Onset
 * @typedef {{ onset: Onset, at: number, truth: number, cursor: number, verdict: Verdict }} SyncStep
 *   `at` — час початку за анотацією, мс (час кадру мінус пів вікна); `truth` — індекс події, яку гравець грає
 *   (остання подія анотації, що почалася до `at + TRUTH_SLACK_MS`; −1 — ще жодної); `cursor` — курсор перед цим початком
 */

/**
 * Спроба крок за кроком: на кожен початок — курсор до нього, вердикт і подія, яку насправді грають.
 * @param {ExpectedEvent[]} expected
 * @param {number[]} eventMs час кожної очікуваної події за анотацією, мс (за зростанням)
 * @param {Onset[]} onsets
 * @param {number} windowMs вікно детектора: час кадру — кінець вікна
 * @param {import('../../src/domain/listening.js').ListenTolerances} tol
 * @param {MatchImpl} [impl]
 */
export function syncTrace(expected, eventMs, onsets, windowMs, tol, impl = DOMAIN) {
  let attempt = impl.createAttempt(expected);
  let truth = -1;
  /** @type {SyncStep[]} */
  const steps = [];
  for (const onset of onsets) {
    const at = onset.t - windowMs / 2;
    while (truth + 1 < eventMs.length && eventMs[truth + 1] <= at + TRUTH_SLACK_MS) truth += 1;
    const r = impl.match(expected, attempt, onset.midi, tol);
    steps.push({ onset, at, truth, cursor: attempt.cursor, verdict: r.verdict });
    attempt = r.attempt;
  }
  return { steps, attempt };
}

/**
 * Курсор загублено на кроці, коли подія, яку грають, — далі за вікно наперед: `truth − cursor > lookahead`.
 * Тоді жодна правильно зіграна нота курсор не зрушить, доки випадкова нота не влучить подію у вікні.
 * Індекси рахуються подіями, а не обов'язковими подіями: у GuitarSet нот у дужках немає.
 * @param {SyncStep} s @param {number} lookahead
 */
export const isLost = (s, lookahead) => s.truth - s.cursor > lookahead;

/**
 * Епізоди втрати: найдовші серії кроків поспіль, на яких курсор загублено. `final` — серія триває до останнього
 * початку (курсор так і не повернувся; усе після нього — «курсор не дійшов»).
 * @param {SyncStep[]} steps @param {number} lookahead
 * @returns {{ from: number, to: number, final: boolean }[]} індекси кроків, `to` включно
 */
export function lostEpisodes(steps, lookahead) {
  /** @type {{ from: number, to: number, final: boolean }[]} */
  const episodes = [];
  steps.forEach((s, k) => {
    if (!isLost(s, lookahead)) return;
    const last = episodes.at(-1);
    if (last && last.to === k - 1) last.to = k;
    else episodes.push({ from: k, to: k, final: false });
  });
  const last = episodes.at(-1);
  if (last && last.to === steps.length - 1) last.final = true;
  return episodes;
}

/**
 * Що сталося з кожною подією між курсором і грою на початку епізоду (події `cursor…truth − 1`).
 * Початки події — ті, що почалися від `eventMs[i] − TRUTH_SLACK_MS` до того самого для наступної події.
 * Нота «підходить», якщо збігається з обов'язковою нотою події точно чи через 1…`octaves` октав (як у `match`).
 * - `silent-repeat` — жодного початку, а висота та сама, що в попередній події (повтор без паузи — один початок, ADR-0025);
 * - `silent` — жодного початку;
 * - `ringing` — нота, що підходить, була, але `match` визнав її відзвуком;
 * - `alias` — нота, що підходить, була, але влучила іншу подію з тією самою висотою;
 * - `beyond` — нота, що підходить, була, але `match` визнав її зайвою: подія вже була за вікном курсора;
 * - `wrong` — початки були, але жоден не підходить (детектор почув іншу висоту).
 * Долю обирає перший рядок таблиці `FATES`, умова якого виконується (правило 5 CLAUDE.md).
 * @param {ExpectedEvent[]} expected @param {number[]} eventMs @param {SyncStep[]} steps @param {SyncStep} start
 * @param {number} octaves
 * @returns {{ event: number, fate: Fate, chord: boolean }[]}
 */
export function spanFates(expected, eventMs, steps, start, octaves) {
  const fits = (/** @type {number} */ midi, /** @type {number} */ pitch) => (midi - pitch) % 12 === 0 && Math.abs(midi - pitch) <= 12 * octaves;
  /** @type {{ event: number, fate: Fate, chord: boolean }[]} */
  const out = [];
  for (let i = start.cursor; i < start.truth; i += 1) {
    const lo = eventMs[i] - TRUTH_SLACK_MS;
    const hi = (eventMs[i + 1] ?? Infinity) - TRUTH_SLACK_MS;
    const own = steps.filter((s) => s.at >= lo && s.at < hi);
    const target = expected[i].required;
    const fitting = own.filter((s) => target.some((p) => fits(s.onset.midi, p)));
    const repeat = i > 0 && expected[i - 1].required.some((p) => target.includes(p));
    const ctx = { own, fitting, repeat };
    const fate = /** @type {{ fate: Fate }} */ (FATES.find((f) => f.test(ctx))).fate;
    out.push({ event: i, fate, chord: target.length >= 2 });
  }
  return out;
}

/** @typedef {'silent-repeat' | 'silent' | 'ringing' | 'alias' | 'beyond' | 'wrong'} Fate */

/**
 * Доля події прольоту, по черзі: `own` — початки події, `fitting` — ті з них, що підходять, `repeat` — висота та сама,
 * що в попередній події.
 * @type {ReadonlyArray<{ fate: Fate, test: (c: { own: SyncStep[], fitting: SyncStep[], repeat: boolean }) => boolean }>}
 */
const FATES = Object.freeze([
  { fate: 'silent-repeat', test: ({ own, repeat }) => !own.length && repeat },
  { fate: 'silent', test: ({ own }) => !own.length },
  { fate: 'ringing', test: ({ fitting }) => fitting.some((s) => s.verdict.kind === 'ringing') },
  { fate: 'alias', test: ({ fitting }) => fitting.some((s) => s.verdict.kind === 'hit') },
  { fate: 'beyond', test: ({ fitting }) => fitting.length > 0 },
  { fate: 'wrong', test: () => true },
]);

/** Детектор не дав для події ноти, що підходить: тиша або інша висота (почута за вікном — почута). @param {Fate} f */
const unheard = (f) => f === 'silent' || f === 'silent-repeat' || f === 'wrong';

/**
 * Найдовша серія подій прольоту поспіль, для яких детектор не дав ноти, що підходить.
 * @param {Fate[]} fates
 */
export function longestUnheard(fates) {
  let best = 0;
  let run = 0;
  for (const f of fates) {
    run = unheard(f) ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return best;
}

/**
 * Сценарії втрати, по черзі: епізод належить першому, умова якого виконується на долях подій прольоту
 * (правило 5 CLAUDE.md). Спершу — серія непочутих нот, довша за вікно наперед: її не перекриє жодне правило
 * пошуку з цим вікном, навіть якщо `match` вирішував усе інше правильно. Далі — відставання, що накопичилось
 * з коротших серій, за тим, яке рішення `match` до нього додало.
 * @type {ReadonlyArray<{ key: string, label: string, test: (fates: Fate[], lookahead: number) => boolean }>}
 */
export const SCENARIOS = Object.freeze([
  { key: 'gap', label: 'серія непочутих нот, довша за вікно наперед', test: (f, lookahead) => longestUnheard(f) > lookahead },
  { key: 'ringing', label: 'відставання накопичилось; нота з вікна визнана відзвуком', test: (f) => f.includes('ringing') },
  { key: 'alias', label: 'відставання накопичилось; нота влучила іншу подію тієї самої висоти', test: (f) => f.includes('alias') },
  { key: 'scattered', label: 'відставання накопичилось з коротших серій непочутих нот', test: () => true },
]);

/**
 * Розбір одного фрагмента: епізоди, сценарій останнього (того, після якого курсор не повернувся), скільки подій
 * курсор не дійшов, влучання поза синхронізацією, і чи після втрати правильні ноти взагалі чути.
 * @param {ExpectedEvent[]} expected @param {number[]} eventMs @param {Onset[]} onsets @param {number} windowMs
 * @param {import('../../src/domain/listening.js').ListenTolerances} tol
 * @param {boolean[]} chord подія — акорд (поза MVP, ADR-0011)
 */
export function diagnoseExcerpt(expected, eventMs, onsets, windowMs, tol, chord) {
  const { steps, attempt } = syncTrace(expected, eventMs, onsets, windowMs, tol);
  const unreached = attempt.statuses.map((s, i) => i).filter((i) => attempt.statuses[i] === null);
  const episodes = lostEpisodes(steps, tol.lookahead);
  const final = episodes.find((e) => e.final) ?? null;
  const fates = final ? spanFates(expected, eventMs, steps, steps[final.from], tol.octaves) : [];
  const scenario = !unreached.length ? null : final ? SCENARIOS.find((s) => s.test(fates.map((f) => f.fate), tol.lookahead))?.key ?? null : 'end';
  const lostSteps = steps.filter((s) => isLost(s, tol.lookahead));
  // Після втрати: початки, висота яких — точно нота події, яку грають (курсор міг би за них зачепитися),
  // і серії таких початків на подіях, що йдуть одна за одною (k-та нота — наступна подія після (k−1)-ї).
  const after = final ? steps.slice(final.from) : [];
  const right = after.map((s) => s.truth >= 0 && expected[s.truth].required.includes(s.onset.midi));
  let run = 0;
  let runs2 = 0;
  let runs3 = 0;
  after.forEach((s, k) => {
    run = right[k] && k > 0 && right[k - 1] && s.truth === after[k - 1].truth + 1 ? run + 1 : right[k] ? 1 : 0;
    if (run === 2) runs2 += 1;
    if (run === 3) runs3 += 1;
  });
  return {
    steps,
    episodes,
    final,
    fates,
    scenario,
    unreached: unreached.length,
    unreachedSingle: unreached.filter((i) => !chord[i]).length,
    recovered: episodes.filter((e) => !e.final).length,
    lostHits: lostSteps.filter((s) => s.verdict.kind === 'hit').length,
    // Курсор попереду гри більш як на подію: `match` перестрибнув на ноту, якої ще не грали.
    aheadSteps: steps.filter((s) => s.cursor - s.truth > 1).length,
    hits: steps.filter((s) => s.verdict.kind === 'hit').length,
    afterOnsets: after.length,
    afterRight: right.filter(Boolean).length,
    runs2,
    runs3,
  };
}

/**
 * Метрики П5 (критерії зафіксовано до коду, research/guitarset.md, розділ 8). `lostAt` — довідка для розбору
 * перескоків: `resyncsLost`, `falseResyncsLost` — те саме лише для перескоків, коли курсор справді був загублений. Усе — за анотацією (де гравець справді),
 * лише одиночні події (акорди поза MVP, ADR-0011):
 * - `lostEvents` (К1) — події, на кінці яких курсор відстає від гри більш як на вікно: `i − курсор > lookahead`, де
 *   курсор — після всіх початків, що почалися до початку наступної події (з `TRUTH_SLACK_MS`);
 * - `confirmedHits` (К2) — влучені події, ноту яких справді почуто, коли гравець був на ній чи сусідній (±1):
 *   є початок з висотою, що підходить (точно чи через 1…`octaves` октав), і подією, яку грають, у межах ±1;
 *   сусідня подія, у якій ця висота теж є, підтверджує лише себе (повтор C4 C4 — не два підтвердження).
 *   Випадкові влучання загубленого курсора (нота з іншого місця п'єси) сюди не входять;
 * - `resyncs`, `falseResyncs` (К3) — перескоки повторної прив'язки (вердикт `hit` з `resync`) і ті з них, після яких
 *   влучена подія далі ніж на 1 від тієї, яку грають;
 * - `jumps`, `falseJumps` — довідка: звичайні перескоки в межах вікна (влучання з пропусками) і хибні з них.
 * @param {ExpectedEvent[]} expected @param {number[]} eventMs @param {Onset[]} onsets @param {number} windowMs
 * @param {import('../../src/domain/listening.js').ListenTolerances} tol @param {boolean[]} chord
 * @param {MatchImpl} [impl]
 */
export function syncMetrics(expected, eventMs, onsets, windowMs, tol, chord, impl = DOMAIN) {
  const { steps, attempt } = syncTrace(expected, eventMs, onsets, windowMs, tol, impl);
  const fits = (/** @type {number} */ midi, /** @type {number} */ pitch) => (midi - pitch) % 12 === 0 && Math.abs(midi - pitch) <= 12 * tol.octaves;
  const single = expected.map((e, i) => i).filter((i) => !chord[i]);
  // Курсор на кінці кожної події: після кроків, що почалися до (початок наступної − TRUTH_SLACK_MS).
  const cursorAtEnd = expected.map((_, i) => {
    const end = (eventMs[i + 1] ?? Infinity) - TRUTH_SLACK_MS;
    let cursor = 0;
    for (const s of steps) {
      if (s.at >= end) break;
      cursor = s.verdict.kind === 'hit' ? s.verdict.event + 1 : s.cursor;
    }
    return cursor;
  });
  // Початок підтверджує подію i, якщо його висота підходить, а грають i чи сусідню (±1, похибка часу). Сусідня
  // подія з тією самою висотою підтверджує лише себе: інакше нота повтору (C4 C4) підтверджувала б обидві.
  const has = (/** @type {number} */ j, /** @type {number} */ midi) => j >= 0 && j < expected.length && expected[j].required.some((p) => fits(midi, p));
  const confirms = (/** @type {SyncStep} */ s, /** @type {number} */ i) =>
    has(i, s.onset.midi) && (s.truth === i || (Math.abs(s.truth - i) === 1 && !has(s.truth, s.onset.midi)));
  const hitSteps = steps.filter((s) => s.verdict.kind === 'hit');
  const off = (/** @type {SyncStep} */ s) => s.verdict.kind === 'hit' && Math.abs(s.verdict.event - s.truth) > 1;
  const resyncs = hitSteps.filter((s) => s.verdict.kind === 'hit' && /** @type {any} */ (s.verdict).resync);
  const jumps = hitSteps.filter((s) => s.verdict.kind === 'hit' && !(/** @type {any} */ (s.verdict).resync) && s.verdict.skipped.length > 0);
  return {
    steps,
    attempt,
    single: single.length,
    lostEvents: single.filter((i) => i - cursorAtEnd[i] > tol.lookahead).length,
    hits: single.filter((i) => attempt.statuses[i] === 'hit').length,
    confirmedHits: single.filter((i) => attempt.statuses[i] === 'hit' && steps.some((s) => confirms(s, i))).length,
    resyncs: resyncs.length,
    falseResyncs: resyncs.filter(off).length,
    // Перескоки прив'язки за тим, чи курсор на ту мить справді був загублений (за анотацією): оцінка зверху для
    // умови «загублено» в домені, якої домен знати не може.
    resyncsLost: resyncs.filter((s) => isLost(s, tol.lookahead)).length,
    falseResyncsLost: resyncs.filter((s) => isLost(s, tol.lookahead) && off(s)).length,
    jumps: jumps.length,
    falseJumps: jumps.filter(off).length,
    unreached: single.filter((i) => attempt.statuses[i] === null).length,
    extras: attempt.extras.length,
    ahead: steps.filter((s) => s.cursor - s.truth > 1).length,
  };
}

/** Лише лічильники `syncMetrics` (без кроків і спроби) — для підсумовування по фрагментах. @param {ReturnType<typeof syncMetrics>} m */
export function criteriaCounts(m) {
  return /** @type {Record<string, number>} */ (Object.fromEntries(Object.entries(m).filter(([, v]) => typeof v === 'number')));
}

/** Лічильники таблиці критеріїв: група без фрагментів дає нулі, а не `undefined`. */
const CRITERIA_KEYS = Object.freeze(['single', 'lostEvents', 'confirmedHits', 'resyncs', 'falseResyncs', 'resyncsLost', 'falseResyncsLost', 'hits', 'unreached', 'extras', 'ahead', 'jumps', 'falseJumps']);
const fmt = (/** @type {number} */ x) => x.toLocaleString('uk-UA');
const pct = (/** @type {number} */ a, /** @type {number} */ b) => (b ? `${((100 * a) / b).toFixed(1)} %` : '—');

/**
 * Таблиця критеріїв П5: рядок на групу, лічильники фрагментів групи підсумовано.
 * @param {{ label: string, counts: Record<string, number>[] }[]} rows
 */
export function printCriteria(rows) {
  console.log('| Прогін | Одиночних подій | К1: курсор загублений | К2: підтверджені влучання | К3: перескоків прив\'язки | К3: з них хибних | Довідка: перескоків, коли курсор справді загублений / з них хибних | Довідка: влучено | Довідка: курсор не дійшов | Довідка: зайвих | Довідка: курсор попереду гри (початків) | Довідка: перескоків у вікні / хибних |');
  console.log('|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const { label, counts } of rows) {
    /** @type {Record<string, number>} */
    const s = Object.fromEntries(CRITERIA_KEYS.map((k) => [k, 0]));
    for (const c of counts) for (const [k, v] of Object.entries(c)) s[k] = (s[k] ?? 0) + v;
    console.log(`| ${label} | ${fmt(s.single)} | ${fmt(s.lostEvents)} (${pct(s.lostEvents, s.single)}) | ${fmt(s.confirmedHits)} (${pct(s.confirmedHits, s.single)}) | ${fmt(s.resyncs)} | ${fmt(s.falseResyncs)} (${pct(s.falseResyncs, s.resyncs)}) | ${fmt(s.resyncsLost)} / ${fmt(s.falseResyncsLost)} (${pct(s.falseResyncsLost, s.resyncsLost)}) | ${pct(s.hits, s.single)} | ${pct(s.unreached, s.single)} | ${fmt(s.extras)} | ${fmt(s.ahead)} | ${fmt(s.jumps)} / ${fmt(s.falseJumps)} (${pct(s.falseJumps, s.jumps)}) |`);
  }
}
