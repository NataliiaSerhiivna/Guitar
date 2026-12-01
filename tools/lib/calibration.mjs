// Калібрування ваг складності під оцінки користувачки (M4, docs/research/difficulty.md, ADR-0017).
// Чиста математика без файлів: перебір ваг на симплексі, MAE, рангова кореляція Спірмена, leave-one-out.

/**
 * Усі вектори з `k` невід'ємних ваг, кратних `step`, із сумою 1.
 * Перебір у фіксованому порядку, тож результат калібрування детермінований.
 * @param {number} k
 * @param {number} step
 * @returns {Generator<number[]>}
 */
export function* simplexGrid(k, step) {
  const units = Math.round(1 / step);
  if (Math.abs(units * step - 1) > 1e-9) throw new Error(`крок ${step} не ділить 1 націло`);
  /** @param {number} left @param {number} slots @returns {Generator<number[]>} */
  function* rec(left, slots) {
    if (slots === 1) {
      yield [left];
      return;
    }
    for (let u = 0; u <= left; u++) for (const rest of rec(left - u, slots - 1)) yield [u, ...rest];
  }
  for (const v of rec(units, k)) yield v.map((u) => u / units);
}

/**
 * Середня абсолютна похибка.
 * @param {number[]} predicted
 * @param {number[]} actual
 */
export function mae(predicted, actual) {
  return predicted.reduce((s, p, i) => s + Math.abs(p - actual[i]), 0) / predicted.length;
}

/**
 * Ранги з усередненням для однакових значень (1 — найменше).
 * @param {number[]} xs
 */
export function ranks(xs) {
  const order = xs.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]);
  const r = new Array(xs.length);
  for (let i = 0; i < order.length; ) {
    let j = i;
    while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
    for (let t = i; t <= j; t++) r[order[t][1]] = (i + j) / 2 + 1;
    i = j + 1;
  }
  return r;
}

/**
 * Рангова кореляція Спірмена: кореляція Пірсона між рангами (коректна й за однакових значень).
 * Якщо в одного з рядів усі значення однакові, повертає 0.
 * @param {number[]} a
 * @param {number[]} b
 */
export function spearman(a, b) {
  const ra = ranks(a);
  const rb = ranks(b);
  const m = (/** @type {number[]} */ xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const ma = m(ra);
  const mb = m(rb);
  let cov = 0;
  let va = 0;
  let vb = 0;
  for (let i = 0; i < ra.length; i++) {
    cov += (ra[i] - ma) * (rb[i] - mb);
    va += (ra[i] - ma) ** 2;
    vb += (rb[i] - mb) ** 2;
  }
  return va && vb ? cov / Math.sqrt(va * vb) : 0;
}

/**
 * @typedef {(factors: number[], weights: number[]) => number} Predict
 * Передбачений рівень пісні за нормалізованими чинниками і вагами.
 */

/**
 * Ваги з найменшою MAE на заданих піснях. За рівної MAE лишаються перші в порядку перебору.
 * @param {number[][]} rows нормалізовані чинники кожної пісні
 * @param {number[]} scores оцінки користувачки
 * @param {Predict} predict
 * @param {number} step крок сітки
 * @returns {{ weights: number[], mae: number }}
 */
export function fitWeights(rows, scores, predict, step) {
  if (!rows.length) throw new Error('fitWeights: немає жодної пісні для підбору ваг');
  let best = { weights: /** @type {number[]} */ ([]), mae: Infinity };
  for (const w of simplexGrid(rows[0].length, step)) {
    const e = mae(rows.map((r) => predict(r, w)), scores);
    if (e < best.mae - 1e-12) best = { weights: w, mae: e };
  }
  return best;
}

/**
 * Leave-one-out: для кожної пісні ваги підбираються на решті, а похибка рахується на ній.
 * Це чесна оцінка, як формула поводитиметься на новій пісні.
 * @param {number[][]} rows
 * @param {number[]} scores
 * @param {Predict} predict
 * @param {number} step
 * @returns {{ predicted: number[], mae: number, spearman: number }}
 */
export function leaveOneOut(rows, scores, predict, step) {
  if (rows.length < 2) throw new Error('leaveOneOut: потрібно щонайменше 2 пісні');
  const predicted = rows.map((row, i) => {
    const { weights } = fitWeights(
      rows.filter((_, j) => j !== i),
      scores.filter((_, j) => j !== i),
      predict,
      step,
    );
    return predict(row, weights);
  });
  return { predicted, mae: mae(predicted, scores), spearman: spearman(predicted, scores) };
}

/**
 * Межа нормалізації за правилом ADR-0017: найбільше значення чинника, округлене вгору
 * до кроку 0,1 для часток (одиниця «частка») і 0,5 для решти. Значення, що вже кратне кроку, лишається.
 * @param {number} max
 * @param {string} unit
 */
export function capByRule(max, unit) {
  const step = unit === 'частка' ? 0.1 : 0.5;
  // Округлення до 1e-9 прибирає похибку ділення з рухомою комою (0,3 / 0,1 = 2,9999…).
  return Math.max(step, Math.ceil(Math.round((max / step) * 1e9) / 1e9) * step);
}

/**
 * Лінійна регресія методом найменших квадратів: y ≈ a + b·x. Якщо всі x однакові, b = 0.
 * @param {number[]} xs
 * @param {number[]} ys
 * @returns {{ a: number, b: number }}
 */
export function linearFit(xs, ys) {
  if (!xs.length) throw new Error('linearFit: порожні дані');
  const mx = xs.reduce((s, x) => s + x, 0) / xs.length;
  const my = ys.reduce((s, y) => s + y, 0) / ys.length;
  let cov = 0;
  let varX = 0;
  xs.forEach((x, i) => {
    cov += (x - mx) * (ys[i] - my);
    varX += (x - mx) ** 2;
  });
  const b = varX ? cov / varX : 0;
  return { a: my - b * mx, b };
}

/**
 * Leave-one-out для розтягування шкали: a і b підбираються на решті пісень, похибка — на відкладеній.
 * @param {number[]} xs одне число на пісню (наприклад, рівень з рівними вагами / 100)
 * @param {number[]} scores
 * @returns {{ predicted: number[], mae: number, spearman: number }}
 */
export function leaveOneOutLinear(xs, scores) {
  const predicted = xs.map((x, i) => {
    const { a, b } = linearFit(xs.filter((_, j) => j !== i), scores.filter((_, j) => j !== i));
    return a + b * x;
  });
  return { predicted, mae: mae(predicted, scores), spearman: spearman(predicted, scores) };
}

/**
 * Leave-one-out для «формули без формули»: передбачення — середня оцінка решти пісень.
 * @param {number[]} scores
 */
export function leaveOneOutMean(scores) {
  const predicted = scores.map((_, i) => {
    const rest = scores.filter((_, j) => j !== i);
    return rest.reduce((s, x) => s + x, 0) / rest.length;
  });
  return { predicted, mae: mae(predicted, scores) };
}
