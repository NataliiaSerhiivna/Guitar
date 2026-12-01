// Калібрування ваг складності (M4): парсер PDF → чинники → перебір ваг під оцінки користувачки.
// Запуск: node tools/calibrate-difficulty.mjs [крок сітки, за замовчуванням 0.05]
// Друкує всі таблиці docs/research/difficulty.md: чинники, кореляції, варіанти ваг з похибкою підгонки й LOO.
// Оцінки: docs/research/difficulty-scores.json; PDF: test/fixtures/private/pdf/.
import { readFile } from 'node:fs/promises';
import { createPdfTabParser } from '../src/adapters/pdf-tab-parser.js';
import { FACTORS, measureFactors, normalizeFactors, levelOf, DEFAULT_WEIGHTS } from '../src/domain/difficulty.js';
import { capByRule, fitWeights, leaveOneOut, leaveOneOutLinear, leaveOneOutMean, linearFit, mae, spearman } from './lib/calibration.mjs';

const step = Number(process.argv[2] ?? 0.05);
const PDF_DIR = new URL('../test/fixtures/private/pdf/', import.meta.url);
const { _: _note, ...scoresByFile } = JSON.parse(await readFile(new URL('../docs/research/difficulty-scores.json', import.meta.url), 'utf8'));
void _note;

const ids = FACTORS.map((f) => f.id);
/** Передбачення так само, як у застосунку: levelOf з округленням і межами 1…100. */
const predict = (/** @type {number[]} */ f, /** @type {number[]} */ w) =>
  levelOf(/** @type {any} */ (Object.fromEntries(ids.map((id, i) => [id, f[i]]))), /** @type {any} */ (Object.fromEntries(ids.map((id, i) => [id, w[i]]))));

const songs = [];
for (const [file, { score, timeSignature }] of Object.entries(scoresByFile)) {
  const parsed = await createPdfTabParser().parse(new Uint8Array(await readFile(new URL(file, PDF_DIR))));
  if (parsed.kind !== 'tab') throw new Error(`${file}: ${parsed.kind}`);
  // Розмір парсер не витягує, тож його задано вручну — так само, як у M6 на екрані перевірки.
  const tab = { ...parsed.tab, timeSignature };
  const raw = measureFactors(tab);
  songs.push({ file, score, tempo: tab.tempo, timeSignature, raw, norm: normalizeFactors(raw) });
}
const rows = songs.map((s) => ids.map((id) => s.norm[id]));
const scores = songs.map((s) => s.score);
const fmt = (/** @type {number} */ x, d = 2) => x.toFixed(d);
const name = (/** @type {string} */ file) => file.replace(/\.pdf$/, '');
const weightsText = (/** @type {number[]} */ w) => ids.map((id, i) => `${id} ${fmt(w[i])}`).join(', ');

// Межі нормалізації: правило ADR-0017 проти констант у коді.
console.log('| Чинник | Максимум серед пісень | Межа за правилом | Межа в коді |');
for (const f of FACTORS) {
  const max = Math.max(...songs.map((s) => s.raw[f.id]));
  const rule = capByRule(max, f.unit);
  console.log(`| ${f.id} (${f.unit}) | ${fmt(max)} | ${rule} | ${f.cap}${Math.abs(rule - f.cap) > 1e-9 ? ' ✗ НЕ ЗБІГАЄТЬСЯ' : ''} |`);
}

console.log(`
| Пісня | Темп | Розмір | ${FACTORS.map((f) => `${f.id} (${f.unit})`).join(' | ')} | Оцінка |`);
for (const s of songs) console.log(`| ${name(s.file)} | ${s.tempo ?? '—'} | ${s.timeSignature.join('/')} | ${ids.map((id) => `${fmt(s.raw[id])} → ${fmt(s.norm[id])}`).join(' | ')} | ${s.score} |`);

// Кореляція кожного чинника окремо з оцінками.
console.log('\nСпірмен чинник ↔ оцінка:', ids.map((id, i) => `${id} ${fmt(spearman(rows.map((r) => r[i]), scores))}`).join(', '));
console.log(`Ваги в коді (DEFAULT_WEIGHTS): ${weightsText(ids.map((id) => DEFAULT_WEIGHTS[id]))}`);

const equal = ids.map(() => 1 / ids.length);
const eqPred = rows.map((r) => predict(r, equal));
const fit = fitWeights(rows, scores, predict, step);
const fitPred = rows.map((r) => predict(r, fit.weights));
const loo = leaveOneOut(rows, scores, predict, step);

console.log('\n| Варіант | MAE підгонки | Спірмен підгонки | MAE LOO | Спірмен LOO |');
console.log(`| Середня оцінка решти (без формули) | — | — | ${fmt(leaveOneOutMean(scores).mae, 1)} | — |`);
// Рівні ваги нічого не підбирають, тож похибка на всіх піснях і є похибкою LOO.
console.log(`| Рівні ваги | ${fmt(mae(eqPred, scores), 1)} | ${fmt(spearman(eqPred, scores))} | ${fmt(mae(eqPred, scores), 1)} | ${fmt(spearman(eqPred, scores))} |`);
console.log(`| Підібрані, крок ${step} (${weightsText(fit.weights)}) | ${fmt(fit.mae, 1)} | ${fmt(spearman(fitPred, scores))} | ${fmt(loo.mae, 1)} | ${fmt(loo.spearman)} |`);
for (const st of [0.1, 0.2, 0.25, 0.5].filter((x) => x !== step)) {
  const f = fitWeights(rows, scores, predict, st);
  const l = leaveOneOut(rows, scores, predict, st);
  const p = rows.map((r) => predict(r, f.weights));
  console.log(`| Підібрані, крок ${st} (${weightsText(f.weights)}) | ${fmt(f.mae, 1)} | ${fmt(spearman(p, scores))} | ${fmt(l.mae, 1)} | ${fmt(l.spearman)} |`);
}
// Розтягування шкали: рівні ваги + a + b·x (2 параметри).
const eqMean = rows.map((r) => r.reduce((x, y) => x + y, 0) / r.length);
const lin = linearFit(eqMean, scores);
const linPred = eqMean.map((x) => lin.a + lin.b * x);
const linLoo = leaveOneOutLinear(eqMean, scores);
console.log(`| Рівні ваги + розтягування шкали (a ${fmt(lin.a, 1)}, b ${fmt(lin.b, 1)}) | ${fmt(mae(linPred, scores), 1)} | ${fmt(spearman(linPred, scores))} | ${fmt(linLoo.mae, 1)} | ${fmt(linLoo.spearman)} |`);

console.log(`\n| Пісня | Оцінка | Рівні ваги | Підібрані (крок ${step}) | LOO (крок ${step}) |`);
songs.forEach((s, i) => console.log(`| ${name(s.file)} | ${s.score} | ${eqPred[i]} | ${fitPred[i]} | ${loo.predicted[i]} |`));
