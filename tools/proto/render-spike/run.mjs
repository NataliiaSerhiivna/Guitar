// Відтворює таблицю з docs/research/tab-rendering.md: піднімає Vite, відкриває спайк у Chromium
// (Playwright) на 1 і 64 тактах і друкує заміри обох рендерерів. Час — медіана кількох запусків сторінки.
//   node tools/proto/render-spike/run.mjs [запусків=5]
import { createServer } from 'vite';
/* global document */ // тіло waitForFunction виконується в браузері
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const RUNS = Number(process.argv[2] ?? 5);
const SIZES = [1, 64];
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

const server = await createServer({ server: { port: 0 }, logLevel: 'silent', clearScreen: false });
await server.listen();
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ channel: 'chrome' }); // як у playwright.config.js: встановлений Chrome
try {
  const rows = [];
  for (const bars of SIZES) {
    const runs = [];
    for (let i = 0; i < RUNS; i++) {
      const page = await browser.newPage();
      await page.goto(`${base}tools/proto/render-spike/index.html?bars=${bars}`);
      await page.waitForFunction(() => JSON.parse(document.getElementById('out').textContent || '{}').alphaTab?.recolorMedianMs !== undefined, null, { timeout: 60_000 });
      runs.push(JSON.parse(await page.locator('#out').textContent()));
      await page.close();
    }
    for (const kind of ['svg', 'alphaTab']) {
      const pick = (key) => median(runs.map((r) => r[kind][key]));
      rows.push({
        тактів: bars,
        рендерер: kind,
        'перший рендеринг, мс': pick('firstRenderMs'),
        'перефарбувати ноту, мс': pick('recolorMedianMs'),
        'курсор на подію, мс': pick('cursorMedianMs'),
        'вузлів SVG': kind === 'svg' ? pick('nodes') : pick('svgNodes'),
      });
    }
  }
  console.table(rows);
  // Що alphaTab додав би до збірки застосунку (розмір і gzip).
  const kb = (n) => Math.round(n / 1024);
  console.table(
    ['alphaTab.core.min.mjs', 'font/Bravura.woff2'].map((file) => {
      const bytes = readFileSync(new URL(`../../../node_modules/@coderline/alphatab/dist/${file}`, import.meta.url));
      return { файл: file, КБ: kb(bytes.length), 'КБ gzip': kb(gzipSync(bytes).length) };
    }),
  );
} finally {
  await browser.close();
  await server.close();
}
