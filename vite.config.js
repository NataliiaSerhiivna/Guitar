// Збирання і офлайн (M13, ADR-0029). Service worker генерує vite-plugin-pwa (режим generateSW): власного
// коду SW немає, а все, що потрібно застосунку, кешується під час встановлення (precache).
// Що кожен файл збірки справді є в precache-маніфесті, перевіряє `node tools/check-precache.mjs`
// (і test/tools/check-precache.test.js) — Workbox пропускає файли мовчки.
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

/**
 * Колір зі змінних дизайну: tokens.css — єдине місце кольорів (ADR-0020), маніфест бере їх звідти.
 * @param {string} name назва змінної без `--`
 */
function token(name) {
  const css = readFileSync(new URL('./src/ui/styles/tokens.css', import.meta.url), 'utf8');
  const value = css.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{3,8})`))?.[1];
  if (!value) throw new Error(`tokens.css: немає змінної --${name}`);
  return value;
}

/**
 * Найбільший файл збірки — worker pdfjs (≈ 2,3 МБ), а типовий ліміт Workbox — 2 МБ: без цього worker
 * випав би з кешу, і імпорт PDF офлайн зламався б лише в production.
 */
const MAX_PRECACHE_BYTES = 4 * 1024 * 1024;

export default defineConfig({
  plugins: [
    VitePWA({
      // Нова версія не береться сама: її вмикає кнопка «Оновити», яка чекає завершення запису (ADR-0029).
      registerType: 'prompt',
      // Реєструє src/adapters/pwa.js через `virtual:pwa-register`, а не скрипт, вставлений в index.html.
      injectRegister: false,
      manifest: {
        name: 'Гітарний щоденник',
        short_name: 'Щоденник',
        description: 'Таби, практика з мікрофоном, записи, журнал занять',
        lang: 'uk',
        start_url: '/',
        display: 'standalone',
        background_color: token('color-bg'),
        theme_color: token('color-sidebar'),
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      },
      workbox: {
        // `mjs` — worker pdfjs (`pdf.worker-*.mjs`); типовий шаблон Workbox його не бере. `svg` — іконка з public/.
        // manifest.webmanifest плагін додає сам.
        globPatterns: ['**/*.{js,mjs,css,html,svg}'],
        maximumFileSizeToCacheInBytes: MAX_PRECACHE_BYTES,
        navigateFallback: 'index.html',
        // Кеші precache від старіших версій формату Workbox (після оновлення самої бібліотеки). Застарілі файли
        // нашої збірки новий SW прибирає й без цього — щойно стає активним, тобто після «Оновити» (ADR-0029).
        cleanupOutdatedCaches: true,
      },
      // У dev SW немає: e2e на dev-сервері (e2e/*.spec.js) працюють як раніше; офлайн — на збірці (e2e/offline/).
      devOptions: { enabled: false },
    }),
  ],
});
