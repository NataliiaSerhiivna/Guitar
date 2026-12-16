// Діагностика синхронізації курсора (tools/lib/cursor-sync.mjs, П5): синтетичні послідовності, без GuitarSet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LISTEN_TOLERANCES } from '../../src/domain/listening.js';
import { SCENARIOS, TRUTH_SLACK_MS, criteriaCounts, diagnoseExcerpt, longestUnheard, lostEpisodes, printCriteria, spanFates, syncMetrics, syncTrace } from '../../tools/lib/cursor-sync.mjs';
import * as resyncV1 from '../../tools/proto/resync-v1/listening.js';

const TOL = LISTEN_TOLERANCES;

/** Одиночні події з висотами `pitches`, кожна через 200 мс. */
function excerpt(/** @type {number[]} */ pitches) {
  const expected = pitches.map((p, i) => ({ bar: 1, event: i, required: [p], optional: [], polyphonic: false }));
  return { expected, eventMs: pitches.map((_, i) => 200 * i), chord: pitches.map(() => false) };
}
/** Початки нот: [подія, висота] → час події (вікно детектора 0, тож час кадру — час початку). */
const play = (/** @type {number[]} */ eventMs, /** @type {[number, number][]} */ notes) => notes.map(([i, midi]) => ({ midi, t: eventMs[i] }));

test('syncTrace: подія, яку грають, — остання, що почалася до початку + TRUTH_SLACK_MS; курсор — до вердикту', () => {
  const { expected, eventMs } = excerpt([60, 62, 64]);
  const { steps } = syncTrace(expected, eventMs, [{ midi: 60, t: 0 }, { midi: 62, t: 200 - TRUTH_SLACK_MS }], 0, TOL);
  assert.deepEqual(steps.map((s) => [s.truth, s.cursor, s.verdict.kind]), [[0, 0, 'hit'], [1, 1, 'hit']]);
});

test('diagnoseExcerpt: 4 непочуті ноти поспіль (більше за вікно 3) — курсор загублено назавжди, сценарій gap', () => {
  const { expected, eventMs, chord } = excerpt([60, 62, 64, 65, 67, 69, 71]);
  const d = diagnoseExcerpt(expected, eventMs, play(eventMs, [[0, 60], [5, 69], [6, 71]]), 0, TOL, chord);
  assert.equal(d.scenario, 'gap');
  assert.deepEqual(d.fates.map((f) => f.fate), ['silent', 'silent', 'silent', 'silent']);
  assert.equal(d.unreached, 6, 'курсор лишився на події 1');
  assert.equal(d.recovered, 0);
  assert.equal(d.afterRight, 2, 'обидві ноти після втрати — точно ті, що грають');
  assert.equal(d.runs2, 1, 'дві правильні ноти на подіях поспіль');
});

test('diagnoseExcerpt: 3 непочуті ноти поспіль вікно перекриває — втрати немає', () => {
  const { expected, eventMs, chord } = excerpt([60, 62, 64, 65, 67]);
  const d = diagnoseExcerpt(expected, eventMs, play(eventMs, [[0, 60], [4, 67]]), 0, TOL, chord);
  assert.equal(d.episodes.length, 0);
  assert.equal(d.scenario, null);
  assert.equal(d.unreached, 0);
});

test('lostEpisodes: серії кроків із загубленим курсором; final — лише та, що триває до останнього початку', () => {
  const step = (/** @type {number} */ truth, /** @type {number} */ cursor) => /** @type {any} */ ({ truth, cursor });
  const steps = [step(0, 0), step(5, 0), step(6, 1), step(6, 5), step(9, 5), step(10, 5)];
  assert.deepEqual(lostEpisodes(steps, 3), [{ from: 1, to: 2, final: false }, { from: 4, to: 5, final: true }]);
});

test('spanFates: тиша, повтор без паузи, відзвук, влучання іншої події, інша висота', () => {
  const { expected, eventMs } = excerpt([60, 62, 62, 64, 65, 67]);
  const step = (/** @type {number} */ at, /** @type {number} */ midi, /** @type {any} */ verdict) => /** @type {any} */ ({ at, onset: { midi, t: at }, verdict });
  const steps = [
    step(0, 60, { kind: 'hit', event: 0 }), // подія 0 — до прольоту
    // подія 1 (62) — тиша; подія 2 (62) — тиша, повтор попередньої висоти
    step(600, 64, { kind: 'ringing' }), // подія 3 — відзвук
    step(800, 53, { kind: 'hit', event: 1 }), // подія 4 (65) — на октаву нижче влучила іншу подію
    step(1000, 61, { kind: 'extra', bar: 1 }), // подія 5 (67) — інша висота
  ];
  const fates = spanFates(expected, eventMs, steps, /** @type {any} */ ({ cursor: 1, truth: 6 }), 2);
  assert.deepEqual(fates.map((f) => f.fate), ['silent', 'silent-repeat', 'ringing', 'alias', 'wrong']);
});

test('longestUnheard: тиша й інша висота — непочуті, відзвук, влучання іншої події й почуте за вікном — почуті', () => {
  assert.equal(longestUnheard(['silent', 'wrong', 'ringing', 'silent-repeat', 'silent', 'wrong', 'alias']), 3);
  assert.equal(longestUnheard(['silent', 'silent', 'beyond', 'silent', 'silent']), 2);
});

test('spanFates: нота, що підходить, але визнана зайвою (подія за вікном), — beyond, а не wrong', () => {
  const { expected, eventMs } = excerpt([60, 62, 64]);
  const steps = [/** @type {any} */ ({ at: 200, onset: { midi: 62, t: 200 }, verdict: { kind: 'extra', bar: 1 } })];
  assert.deepEqual(spanFates(expected, eventMs, steps, /** @type {any} */ ({ cursor: 1, truth: 2 }), 2).map((f) => f.fate), ['beyond']);
});

test('syncMetrics К2: нота повтору (C4 C4) підтверджує лише свою подію, а не сусідню з тією самою висотою', () => {
  // Події 1 і 2 — та сама 60 без паузи; почуто один початок, коли грають подію 2. Курсор на 1 — він «влучає» подію 1,
  // але гравець уже на 2: курсор відстав на подію, і це влучання не підтверджене.
  const { expected, eventMs, chord } = excerpt([62, 60, 60, 64, 65]);
  const m = syncMetrics(expected, eventMs, play(eventMs, [[0, 62], [2, 60]]), 0, TOL, chord);
  assert.equal(m.hits, 2, 'події 0 і 1');
  assert.equal(m.confirmedHits, 1, 'лише подія 0');
});

test('printCriteria: група без фрагментів — нулі, а не помилка', (t) => {
  const log = t.mock.method(console, 'log', () => {});
  printCriteria([{ label: 'порожньо', counts: [] }]);
  assert.match(String(log.mock.calls.at(-1)?.arguments[0]), /^\| порожньо \| 0 \| 0 \(—\)/);
});

test('SCENARIOS: серія, довша за вікно, важливіша за відзвук; без неї — відзвук, потім влучання іншої події', () => {
  const pick = (/** @type {any[]} */ fates) => SCENARIOS.find((s) => s.test(fates, 3))?.key;
  assert.equal(pick(['ringing', 'silent', 'silent', 'silent', 'silent']), 'gap');
  assert.equal(pick(['ringing', 'silent', 'alias', 'silent']), 'ringing');
  assert.equal(pick(['alias', 'silent', 'silent']), 'alias');
  assert.equal(pick(['silent', 'wrong', 'silent']), 'scattered');
});

test('syncMetrics К1, К2: загублені події — на кінці відстає більш як на вікно; випадкове влучання — не підтверджене', () => {
  // 60 почуто, далі 4 події не почуто, гравець на події 6 грає 64 — та сама висота, що в події 2 (у вікні курсора 1).
  const { expected, eventMs, chord } = excerpt([60, 62, 64, 65, 67, 69, 64, 71]);
  const m = syncMetrics(expected, eventMs, play(eventMs, [[0, 60], [6, 64]]), 0, TOL, chord);
  assert.equal(m.hits, 2, 'подію 2 «влучено» нотою з події 6');
  assert.equal(m.confirmedHits, 1, 'підтверджено лише подію 0');
  // Курсор після події 0 — 1: подія 5 загублена (5 − 1 > 3); випадкове влучання події 2 підтягує курсор до 3, тож подія 6
  // формально не загублена (6 − 3 = 3), а подія 7 — знову так. Перескок у вікні на подію 2 — хибний (грають 6).
  assert.deepEqual([m.lostEvents, m.jumps, m.falseJumps], [2, 1, 1]);
  assert.equal(criteriaCounts(m).steps, undefined, 'у лічильниках немає кроків');
});

test('syncMetrics К3: перескок прив\'язки (знімок В1) — вірний, коли влучена подія — та, яку грають; позначено й «курсор загублений»', () => {
  const { expected, eventMs, chord } = excerpt([60, 62, 64, 62, 64, 65, 65, 67, 67, 69, 71]);
  const notes = /** @type {[number, number][]} */ ([[0, 60], [5, 65], [7, 67], [9, 69]]);
  const m = syncMetrics(expected, eventMs, play(eventMs, notes), 0, { ...resyncV1.LISTEN_TOLERANCES, resyncRun: 3 }, chord, resyncV1);
  assert.deepEqual([m.resyncs, m.falseResyncs, m.resyncsLost, m.falseResyncsLost], [1, 0, 1, 0]);
});
