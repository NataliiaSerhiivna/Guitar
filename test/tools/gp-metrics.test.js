// Метрики еталона 2 (tools/lib/gp-metrics.mjs) на штучних даних: без .gp і PDF, тож працюють у CI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareWithReference } from '../../tools/lib/gp-metrics.mjs';

/**
 * @param {number} string
 * @param {number} fret
 * @param {{ tie?: boolean, ghost?: boolean }} [o]
 */
const ref = (string, fret, { tie = false, ghost = false } = {}) => ({ string, fret, tie, ghost, techniques: [] });
/**
 * @param {number} string
 * @param {number} fret
 * @param {string[]} [techniques]
 */
const got = (string, fret, techniques = []) => ({ string, fret, techniques });

// Такт: 2:8, 2:8, продовження ліги 2:8 у дужках (надруковане), продовження ліги на 6-й (не надруковане).
const REF = [[[ref(2, 8)], [ref(2, 8)], [ref(2, 8, { tie: true })], [ref(6, 3, { tie: true })]]];

test('3′: знаменник — надруковані ноти з паперу, а не «нот .gp мінус пропущені парсером ліги»', () => {
  // Парсер пропустив надруковану (8): за старим знаменником вона «ненадрукована», і 3′ лишається 100 %.
  const missedPrinted = [[[got(2, 8)], [got(2, 8)]]];
  const m = compareWithReference(REF, missedPrinted, 3);
  assert.deepEqual(m.notesPrintedOld, { ok: 2, total: 2 }, 'старе визначення: 100 %, пропуск не видно');
  assert.deepEqual(m.notesPrinted, { ok: 2, total: 3 }, 'нове: 2 з 3 надрукованих');
});

test('зіставлення (8) і 8 детерміноване: порядок нот парсера не змінює метрику прийомів', () => {
  const a = compareWithReference(REF, [[[got(2, 8, ['parenthesized'])], [got(2, 8)], [got(2, 8)]]], 3);
  const b = compareWithReference(REF, [[[got(2, 8)], [got(2, 8)], [got(2, 8, ['parenthesized'])]]], 3);
  assert.deepEqual(a.techniques, b.techniques);
  assert.deepEqual(a.techniques, { hits: 1, expected: 1, found: 1 });
});
