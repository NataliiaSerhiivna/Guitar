// Математика калібрування складності (tools/lib/calibration.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simplexGrid, mae, ranks, spearman, fitWeights, leaveOneOut, linearFit, leaveOneOutLinear, leaveOneOutMean, capByRule } from '../../tools/lib/calibration.mjs';

/** Лінійне передбачення без округлення: 100 × Σ w·f. */
const linear = (/** @type {number[]} */ f, /** @type {number[]} */ w) => 100 * f.reduce((s, x, i) => s + x * w[i], 0);

test('simplexGrid: кількість точок C(n+k−1, k−1), кожна з сумою 1 і невід\'ємна', () => {
  const pts = [...simplexGrid(3, 0.25)];
  assert.equal(pts.length, 15); // C(4+2, 2)
  for (const p of pts) {
    assert.ok(Math.abs(p.reduce((a, b) => a + b, 0) - 1) < 1e-12);
    assert.ok(p.every((x) => x >= 0));
  }
  assert.equal([...simplexGrid(6, 0.05)].length, 53130); // C(25, 5)
  assert.throws(() => [...simplexGrid(2, 0.3)]);
});

test('mae', () => {
  assert.equal(mae([1, 2, 3], [1, 4, 0]), 5 / 3);
});

test('ranks: однакові значення отримують середній ранг', () => {
  assert.deepEqual(ranks([10, 30, 20, 20]), [1, 4, 2.5, 2.5]);
});

test('spearman: 1 для монотонно зростаючої, −1 для спадної, 0 для сталого ряду', () => {
  assert.equal(spearman([1, 2, 3, 4], [10, 20, 30, 1000]), 1);
  assert.equal(spearman([1, 2, 3, 4], [4, 3, 2, 1]), -1);
  assert.equal(spearman([1, 2, 3], [5, 5, 5]), 0);
  // Відома відповідь з однаковими значеннями: ранги [1,2.5,2.5,4] і [1,2,3,4] → r = 0,9487.
  assert.ok(Math.abs(spearman([1, 2, 2, 3], [1, 2, 3, 4]) - 0.9486832980505138) < 1e-12);
});

test('fitWeights знаходить ваги, з якими дані згенеровано', () => {
  const truth = [0.6, 0.0, 0.4];
  const rows = [[0.1, 0.9, 0.2], [0.8, 0.1, 0.3], [0.5, 0.5, 0.9], [0.2, 0.3, 0.7], [0.9, 0.9, 0.1]];
  const scores = rows.map((r) => linear(r, truth));
  const { weights, mae: e } = fitWeights(rows, scores, linear, 0.1);
  assert.ok(e < 1e-9);
  weights.forEach((w, i) => assert.ok(Math.abs(w - truth[i]) < 1e-9));
});

test('leaveOneOut: на точних даних похибка 0, кожна пісня передбачається без неї самої', () => {
  const truth = [0.3, 0.7];
  const rows = [[0.1, 0.9], [0.8, 0.1], [0.5, 0.5], [0.2, 0.3]];
  const scores = rows.map((r) => linear(r, truth));
  const r = leaveOneOut(rows, scores, linear, 0.1);
  assert.ok(r.mae < 1e-9);
  assert.equal(r.spearman, 1);

  // Викид: пісня з оцінкою, що суперечить решті. LOO має бути гіршим за підгонку на всіх.
  const noisy = [...scores];
  noisy[0] = 5;
  assert.ok(leaveOneOut(rows, noisy, linear, 0.1).mae >= fitWeights(rows, noisy, linear, 0.1).mae);
});

test('linearFit: точна пряма відновлюється; сталий x → нахил 0', () => {
  const { a, b } = linearFit([0, 1, 2, 3], [5, 7, 9, 11]);
  assert.ok(Math.abs(a - 5) < 1e-12 && Math.abs(b - 2) < 1e-12);
  assert.deepEqual(linearFit([2, 2], [1, 3]), { a: 2, b: 0 });
});

test('leaveOneOutLinear: на точній прямій похибка 0', () => {
  const r = leaveOneOutLinear([0.1, 0.4, 0.5, 0.9], [20, 50, 60, 100]);
  assert.ok(r.mae < 1e-9);
  assert.equal(r.spearman, 1);
});

test('leaveOneOutMean: передбачення — середня решти', () => {
  assert.deepEqual(leaveOneOutMean([10, 20, 30]).predicted, [25, 20, 15]);
});

test('fitWeights і leaveOneOut на замалій вибірці кидають зрозумілу помилку', () => {
  assert.throws(() => fitWeights([], [], linear, 0.1), /немає жодної пісні/);
  assert.throws(() => leaveOneOut([[0.5]], [50], linear, 0.1), /щонайменше 2/);
});

test('capByRule: максимум угору до 0,1 для часток і 0,5 для решти; кратне кроку лишається', () => {
  assert.equal(capByRule(0.79, 'частка'), 0.8);
  assert.ok(Math.abs(capByRule(0.3, 'частка') - 0.3) < 1e-12);
  assert.equal(capByRule(3, 'ладів'), 3);
  assert.equal(capByRule(1.22, 'ладів'), 1.5);
  assert.equal(capByRule(7.5, 'нот/с'), 7.5);
  assert.equal(capByRule(0, 'ладів'), 0.5);
});
