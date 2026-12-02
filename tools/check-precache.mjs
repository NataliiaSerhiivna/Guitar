// Кожен файл збірки (крім самого SW) є в precache-маніфесті dist/sw.js, і навпаки (M13, ADR-0029).
// Запуск після `vite build`: `node tools/check-precache.mjs [dist]` (у `npm run build` — автоматично).
// Друкує таблицю файлів; код виходу 1, якщо щось не потрапить в офлайн.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { comparePrecache, isServiceWorkerFile, precacheUrls } from './lib/precache.mjs';

const dist = resolve(process.argv[2] ?? 'dist');

/** @param {string} dir @returns {string[]} */
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));

const files = walk(dist).map((f) => relative(dist, f).split(sep).join('/')).sort();
const urls = precacheUrls(readFileSync(join(dist, 'sw.js'), 'utf8'));
const { missing, unknown } = comparePrecache(files, urls);

console.log('| Файл | Розмір, КБ | Офлайн |');
console.log('|---|---|---|');
for (const f of files) {
  const kb = (statSync(join(dist, f)).size / 1024).toFixed(1);
  const mark = isServiceWorkerFile(f) ? 'файл SW' : missing.includes(f) ? '✗ немає в precache' : '✓';
  console.log(`| \`${f}\` | ${kb} | ${mark} |`);
}
for (const u of unknown) console.log(`| \`${u}\` | — | ✗ у маніфесті, але немає в збірці |`);

if (missing.length || unknown.length) {
  console.error(`\nPrecache неповний: ${missing.length} файл(ів) без кешу, ${unknown.length} зайвих адрес. Див. workbox.globPatterns і maximumFileSizeToCacheInBytes у vite.config.js.`);
  process.exitCode = 1;
}
