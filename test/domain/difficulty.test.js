// Складність 1–100 (M4, ADR-0017): чисті функції, тестуються в Node на синтетичних табах.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  computeDifficulty,
  measureFactors,
  normalizeFactors,
  levelOf,
  percentile,
  barSeconds,
  FACTORS,
  DEFAULT_WEIGHTS,
} from '../../src/domain/difficulty.js';

/** @typedef {import('../../src/domain/tab-schema.js').Tab} Tab */
/** @typedef {import('../../src/domain/tab-schema.js').Technique} Technique */
/** @typedef {import('../../src/domain/difficulty.js').FactorId} FactorId */

/**
 * Нота: `fret` — число або 'X' (заглушена без ладу).
 * @param {number} string
 * @param {number|'X'} fret
 * @param {Technique[]} [techniques]
 */
const n = (string, fret, techniques = []) =>
  fret === 'X' ? { string, techniques: /** @type {Technique[]} */ (['mute', ...techniques]) } : { string, fret, techniques };

/**
 * Таб із тактів; кожен такт — масив подій, подія — масив нот.
 * @param {ReturnType<typeof n>[][][]} bars
 * @param {Partial<Tab>} [extra]
 * @returns {Tab}
 */
const tab = (bars, extra = {}) => ({
  id: 't',
  schemaVersion: 1,
  sourceHash: '0'.repeat(64),
  tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'],
  tempo: 60,
  bars: bars.map((events, b) => ({ index: b + 1, events: events.map((notes, i) => ({ index: i, notes })) })),
  ...extra,
});

/** @param {number} a @param {number} b */
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);

/** Вага 1 на одному чиннику, 0 на решті: рівень залежить лише від нього. */
const only = (/** @type {FactorId} */ id) =>
  /** @type {Record<FactorId, number>} */ (Object.fromEntries(FACTORS.map((f) => [f.id, f.id === id ? 1 : 0])));

const SYNTHETIC = JSON.parse(readFileSync(new URL('../fixtures/tabs/synthetic-techniques.json', import.meta.url), 'utf8'));
const THE_LAST_OF_US = JSON.parse(readFileSync(new URL('../fixtures/tabs/the-last-of-us-bars-1-4.json', import.meta.url), 'utf8'));

// --- допоміжні ---

test('percentile: найближчий ранг, порожній масив → 0', () => {
  assert.equal(percentile([], 0.9), 0);
  assert.equal(percentile([5], 0.9), 5);
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9), 9);
  assert.equal(percentile([3, 1, 2], 1), 3);
});

test('barSeconds: 4/4 на 60 BPM — 4 с; 3/4 на 120 — 1,5 с; 6/8 на 60 — 3 с; без темпу й розміру — 4/4 на 90', () => {
  close(barSeconds(tab([], { tempo: 60 })), 4);
  close(barSeconds(tab([], { tempo: 120, timeSignature: [3, 4] })), 1.5);
  close(barSeconds(tab([], { tempo: 60, timeSignature: [6, 8] })), 3);
  const { tempo, ...noTempo } = tab([]);
  void tempo;
  close(barSeconds(/** @type {Tab} */ (noTempo)), (4 * 60) / 90);
});

// --- кожен чинник окремо ---

test('щільність: нот за секунду в середньому по тактах, порожні такти й ноти в дужках не рахуються', () => {
  // 60 BPM, 4/4 → такт 4 с. Такт 1: 8 нот → 2 н/с; такт 2: 4 ноти + 2 у дужках → 1 н/с; такт 3 порожній.
  const t = tab([
    Array.from({ length: 8 }, () => [n(1, 0)]),
    [[n(1, 0)], [n(1, 0)], [n(2, 1), n(3, 2)], [n(1, 0, ['parenthesized'])], [n(2, 0, ['parenthesized'])]],
    [],
  ]);
  close(measureFactors(t).density, 1.5);
});

test('щільність залежить від темпу: удвічі швидше — удвічі щільніше', () => {
  const bars = [[[n(1, 0)], [n(1, 2)]]];
  close(measureFactors(tab(bars, { tempo: 120 })).density, 2 * measureFactors(tab(bars, { tempo: 60 })).density);
});

test('розтяжка: різниця притиснутих ладів у події без 0 і X, 90-й перцентиль', () => {
  // Розтяжки подій: 2 (3–5), 4 (1–5; відкрита 0 не враховується), 0 і X ігноруються → [2, 4] → p90 = 4.
  // Подія з одним притиснутим ладом (7 + відкрита) розтяжки не має.
  const t = tab([[[n(2, 3), n(3, 5)], [n(1, 0), n(2, 1), n(4, 5)], [n(6, 0), n(1, 7)], [n(5, 'X'), n(4, 2), n(3, 2)]]]);
  assert.equal(measureFactors(t).stretch, 4);
});

test('розтяжка: одиночні ноти й ноти в дужках розтяжки не дають', () => {
  assert.equal(measureFactors(tab([[[n(1, 1)], [n(1, 12)]]])).stretch, 0);
  assert.equal(measureFactors(tab([[[n(1, 1), n(2, 9, ['parenthesized'])]]])).stretch, 0);
});

test('переходи: середній зсув середнього ладу між сусідніми подіями, події лише з 0/X пропускаються', () => {
  // Середні лади: 2 → (0 пропуск) → 5 → (X пропуск) → 3: зсуви 3 і 2 → 2,5.
  const t = tab([[[n(1, 2)], [n(1, 0)], [n(2, 4), n(3, 6)]], [[n(6, 'X')], [n(1, 3)]]]);
  close(measureFactors(t).shifts, 2.5);
});

test('пропуски струн: частка пар одиночних нот на несусідніх струнах', () => {
  // Пари одиночних: 1→2 (сусідні), 2→4 (пропуск), 4→1 (пропуск); акорд розриває послідовність: 1→[акорд] не пара.
  const t = tab([[[n(1, 0)], [n(2, 0)], [n(4, 0)], [n(1, 0)], [n(1, 0), n(6, 0)], [n(6, 0)]]]);
  close(measureFactors(t).stringSkips, 2 / 3);
  assert.equal(measureFactors(tab([[[n(1, 0), n(2, 0)]]])).stringSkips, 0);
});

test('техніки: прийомів на такт, `parenthesized` не рахується', () => {
  // Такт 1: H, P, sl. = 3; такт 2: X і B на одній ноті = 2, плюс нота в дужках — 0. Разом 5 / 2.
  const t = tab([
    [[n(3, 5, ['hammer'])], [n(3, 7, ['pull'])], [n(2, 5, ['slide'])]],
    [[n(5, 'X', ['bend'])], [n(4, 2, ['parenthesized'])]],
  ]);
  close(measureFactors(t).techniques, 2.5);
});

test('поліфонія: частка подій із ≥2 нотами, які треба грати', () => {
  // 4 події: акорд, одиночна, «акорд» з однією нотою в дужках (одиночна), акорд → 2/4.
  const t = tab([[[n(1, 0), n(6, 0)], [n(1, 0)], [n(1, 0), n(2, 3, ['parenthesized'])], [n(2, 1), n(3, 2), n(4, 2)]]]);
  close(measureFactors(t).polyphony, 0.5);
});

// --- нормалізація і рівень ---

test('нормалізація: сире / cap, не більше 1', () => {
  const raw = /** @type {Record<FactorId, number>} */ (Object.fromEntries(FACTORS.map((f) => [f.id, f.cap / 2])));
  for (const v of Object.values(normalizeFactors(raw))) close(v, 0.5);
  const big = /** @type {Record<FactorId, number>} */ (Object.fromEntries(FACTORS.map((f) => [f.id, f.cap * 10])));
  for (const v of Object.values(normalizeFactors(big))) assert.equal(v, 1);
});

test('ваги за замовчуванням невід\'ємні й у сумі дають 1, межі додатні', () => {
  close(Object.values(DEFAULT_WEIGHTS).reduce((a, b) => a + b, 0), 1);
  for (const w of Object.values(DEFAULT_WEIGHTS)) assert.ok(w >= 0);
  for (const f of FACTORS) assert.ok(f.cap > 0);
  assert.deepEqual(Object.keys(DEFAULT_WEIGHTS).sort(), FACTORS.map((f) => f.id).sort());
});

test('рівень завжди в межах 1…100', () => {
  const zero = /** @type {Record<FactorId, number>} */ (Object.fromEntries(FACTORS.map((f) => [f.id, 0])));
  const one = /** @type {Record<FactorId, number>} */ (Object.fromEntries(FACTORS.map((f) => [f.id, 1])));
  assert.equal(levelOf(zero), 1);
  assert.equal(levelOf(one), 100);
  assert.equal(computeDifficulty(tab([[[n(1, 0)]]])).level >= 1, true);
  for (const t of [SYNTHETIC, THE_LAST_OF_US]) {
    const { level } = computeDifficulty(t);
    assert.ok(Number.isInteger(level) && level >= 1 && level <= 100, String(level));
  }
});

test('таб лише з пауз (усі такти порожні) не ламає формулу: рівень 1', () => {
  const { level, raw } = computeDifficulty(tab([[], []]));
  assert.equal(level, 1);
  for (const v of Object.values(raw)) assert.equal(v, 0);
});

test('assumedTempo: є, якщо темпу в табі немає', () => {
  assert.equal(computeDifficulty(tab([[[n(1, 0)]]])).assumedTempo, false);
  const { tempo, ...rest } = tab([[[n(1, 0)]]]);
  void tempo;
  assert.equal(computeDifficulty(/** @type {Tab} */ (rest)).assumedTempo, true);
});

test('assumedTimeSignature: є, якщо розміру в табі немає; 6/8 рахується як 3 чверті', () => {
  assert.equal(computeDifficulty(tab([[[n(1, 0)]]])).assumedTimeSignature, true);
  const t68 = tab([[[n(1, 0)], [n(1, 2)], [n(1, 0)]]], { timeSignature: [6, 8] });
  assert.equal(computeDifficulty(t68).assumedTimeSignature, false);
  // 60 BPM, 6/8 = 3 чверті = 3 с, 3 ноти → 1 н/с; без розміру (4/4, 4 с) було б 0,75.
  close(measureFactors(t68).density, 1);
});

test('натуральний флажолет — позиція лівої руки: рахується в переходах, як притиснута нота', () => {
  // Рука торкається струни над 12-м ладом: перехід 2 → 12 → 2 = середній зсув 10.
  const t = tab([[[n(1, 2)], [n(1, 12, ['harmonic'])], [n(1, 2)]]]);
  close(measureFactors(t).shifts, 10);
});

test('функція не змінює таб', () => {
  const t = structuredClone(SYNTHETIC);
  computeDifficulty(t);
  assert.deepEqual(t, SYNTHETIC);
});

// --- монотонність ---

/** Базовий таб із запасом до меж усіх чинників. */
const base = () =>
  tab([
    [[n(3, 2)], [n(2, 3)], [n(1, 2), n(4, 2)], [n(3, 4)]],
    [[n(2, 1)], [n(3, 2)], [n(4, 2), n(5, 3)], [n(3, 2)]],
  ]);

test('більше технік → рівень не нижчий з рівними вагами і з вагою лише на кожному чиннику', () => {
  for (const weights of [DEFAULT_WEIGHTS, ...FACTORS.map((f) => only(f.id))]) {
    let t = base();
    let previous = computeDifficulty(t, weights).level;
    for (const technique of /** @type {Technique[]} */ (['hammer', 'pull', 'slide', 'bend', 'artificial-harmonic'])) {
      t = structuredClone(t);
      t.bars[0].events[0].notes[0].techniques.push(technique);
      const { level } = computeDifficulty(t, weights);
      assert.ok(level >= previous, `${technique}: ${level} < ${previous}`);
      previous = level;
    }
    // Прийоми не змінюють решти чинників, тож рівень зростає лише там, де техніки мають вагу.
    if (weights.techniques > 0) assert.ok(previous > computeDifficulty(base(), weights).level, 'п’ять прийомів мають підвищити рівень');
  }
});

test('нота в дужках не підвищує рівень за жодним чинником', () => {
  const before = computeDifficulty(base());
  const t = base();
  t.bars[0].events.push({ index: 4, notes: [n(6, 9, ['parenthesized']), n(1, 1, ['parenthesized'])] });
  t.bars[1].events[0].notes.push(n(6, 12, ['parenthesized']));
  const after = computeDifficulty(t);
  assert.deepEqual(after.raw, before.raw);
  assert.equal(after.level, before.level);
});

/**
 * Для кожного чинника: зміна, що збільшує лише його, з вагою лише на ньому підвищує рівень.
 * @type {Record<FactorId, (t: Tab) => void>}
 */
const INCREASE = {
  density: (t) => { t.tempo = 120; },
  stretch: (t) => { t.bars[0].events[2].notes = [n(1, 2), n(4, 6)]; },
  shifts: (t) => { t.bars[0].events[1].notes = [n(2, 9)]; },
  stringSkips: (t) => { t.bars[0].events[1].notes = [n(6, 3)]; },
  techniques: (t) => { t.bars[1].events[0].notes[0].techniques.push('slide'); },
  polyphony: (t) => { t.bars[1].events[1].notes.push(n(1, 0)); },
};

for (const f of FACTORS) {
  test(`чинник «${f.id}»: зростання сирого значення підвищує рівень`, () => {
    const before = computeDifficulty(base(), only(f.id));
    const t = base();
    INCREASE[f.id](t);
    const after = computeDifficulty(t, only(f.id));
    assert.ok(after.raw[f.id] > before.raw[f.id], `сире ${f.id} не зросло`);
    assert.ok(after.level > before.level, `з вагою лише на «${f.id}»: ${after.level} ≤ ${before.level}`);
  });
}
