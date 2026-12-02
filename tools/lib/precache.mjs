// Перевірка precache-маніфесту service worker-а (M13, ADR-0029). Workbox мовчки пропускає файли, що не
// підійшли під `globPatterns` чи більші за `maximumFileSizeToCacheInBytes` (так випадав би worker pdfjs, .mjs,
// 2,3 МБ) — і застосунок ламається лише офлайн у production. Тут — чисті функції; запуск — tools/check-precache.mjs.

/**
 * Файли самого SW: `sw.js` і рантайм Workbox, який він підвантажує через `importScripts`. Браузер зберігає їх
 * разом із реєстрацією SW, тож у precache їм бути не треба.
 * @param {string} file шлях відносно dist/ з `/`
 */
export const isServiceWorkerFile = (file) => file === 'sw.js' || /^workbox-[\w-]+\.js$/.test(file);

/**
 * Адреси з `precacheAndRoute([...])` у згенерованому sw.js (мініфікований: `{url:"…",revision:…}`).
 * @param {string} swSource
 * @returns {string[]}
 */
export function precacheUrls(swSource) {
  const start = swSource.indexOf('precacheAndRoute([');
  if (start < 0) throw new Error('sw.js: немає precacheAndRoute — SW згенеровано не Workbox-ом?');
  const end = swSource.indexOf('])', start);
  const list = swSource.slice(start, end);
  return [...list.matchAll(/url:\s*"([^"]+)"/g)].map((m) => m[1]);
}

/**
 * Порівнює файли збірки з маніфестом. `missing` — файл є в dist/, але офлайн його не буде;
 * `unknown` — у маніфесті адреса, якої в збірці немає (встановлення SW впало б).
 * @param {string[]} files усі файли dist/ відносно неї, з `/`
 * @param {string[]} urls адреси з маніфесту
 */
export function comparePrecache(files, urls) {
  const cached = new Set(urls);
  const present = new Set(files);
  return {
    missing: files.filter((f) => !isServiceWorkerFile(f) && !cached.has(f)).sort(),
    unknown: [...cached].filter((u) => !present.has(u)).sort(),
  };
}
