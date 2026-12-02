// Офлайн на production-збірці (M13, ADR-0029). Кожен сценарій доводить, що з кешу service worker-а
// завантажується щось нове: 1) сама сторінка, 2) дані IndexedDB і таб, 3) worker pdfjs, 4) AudioWorklet.
// Плюс один короткий smoke (метроном) — «слухаю» й запис нових файлів не тягнуть (уточнення до плану M13).
//
// Як вимикається мережа: перший візит онлайн → SW встановився (весь precache завантажено) → перезавантаження,
// щоб SW узяв сторінку під контроль → сервер ЗУПИНЕНО і `context.setOffline(true)`. Лише `setOffline` замало:
// у Chrome він історично діяв не на всі запити SW. Із зупиненим сервером мережі немає точно — це перевіряє Node.
//
// Збірка — у тимчасову теку, з того самого vite.config.js; dev-сервер e2e/*.spec.js тут не використовується
// (у dev SW немає). Fixtures для тестів імпортувати з /src не можна: у збірці модулів /src немає.
/* global indexedDB, caches */
import { test, expect } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, preview } from 'vite';
import { encodeWav } from '../../tools/lib/wav.mjs';
import { sawtooth } from '../../tools/lib/signals.mjs';

// Не 5199 (dev-сервер інших e2e) і не 4173 (типовий порт vite preview).
const PORT = 5198;
const ORIGIN = `http://localhost:${PORT}`;
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const OUT = join(tmpdir(), 'guitar-diary-offline-dist');

const TAB = JSON.parse(readFileSync(new URL('../../test/fixtures/tabs/the-last-of-us-bars-1-4.json', import.meta.url), 'utf8'));
const SONG = { id: 'song-tlou', title: 'The Last of Us', artist: 'Santaolalla', status: 'learning', level: 20, tabId: TAB.id, sourceFileId: `${TAB.sourceHash}.pdf`, createdAt: 1 };
const MOVCHATY = fileURLToPath(new URL('../../test/fixtures/private/pdf/Мовчати.pdf', import.meta.url));

// Фейковий мікрофон для тюнера: A2 рівно (110 Гц), пилка з обертонами — як у e2e/tuner.spec.js.
const RATE = 48000;
const wavDir = join(tmpdir(), 'guitar-diary-e2e');
mkdirSync(wavDir, { recursive: true });
const WAV = join(wavDir, 'a2-offline.wav');
writeFileSync(WAV, encodeWav(sawtooth(110, RATE, 3 * RATE, 0.4), RATE));

test.use({
  baseURL: ORIGIN,
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${WAV}`] },
});
// Один сервер на порту за раз: тести по черзі.
test.describe.configure({ mode: 'serial' });

/** @type {import('vite').PreviewServer | null} */
let server = null;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  await build({ root: ROOT, logLevel: 'warn', build: { outDir: OUT, emptyOutDir: true } });
});

test.beforeEach(async () => {
  server = await preview({ root: ROOT, logLevel: 'warn', build: { outDir: OUT }, preview: { port: PORT, strictPort: true } });
});

test.afterEach(async () => {
  await server?.close();
  server = null;
});

/**
 * Перший візит онлайн: SW встановлено (precache завантажено цілком), сторінка під його контролем.
 * @param {import('@playwright/test').Page} page
 */
async function installOnline(page) {
  await page.goto('/');
  await expect(page.locator('song-library table')).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  // Перший візит SW не контролює (registerType: 'prompt', без clientsClaim) — після перезавантаження так.
  await page.reload();
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
}

/**
 * Мережі більше немає: сервер зупинено, контекст офлайн. Перевіряє з Node, що сервер справді не відповідає.
 * @param {import('@playwright/test').BrowserContext} context
 */
async function goOffline(context) {
  await server?.close();
  server = null;
  await context.setOffline(true);
  await expect(fetch(ORIGIN)).rejects.toThrow();
}

/**
 * Відповіді, що прийшли не з SW (тобто з мережі). Офлайн їх бути не повинно. Worker-и й worklet-и Playwright
 * бачить не завжди — для них доказ сам сценарій: без мережі вони б не завантажилися.
 * @param {import('@playwright/test').Page} page
 */
function watchNetwork(page) {
  /** @type {string[]} */
  const fromNetwork = [];
  page.on('response', (response) => {
    const url = response.url();
    if (url.startsWith(ORIGIN) && !response.fromServiceWorker()) fromNetwork.push(url);
  });
  return fromNetwork;
}

/**
 * Кладе таб і пісню прямо в IndexedDB (БД уже створив застосунок) — як e2e/tab-view.spec.js.
 * @param {import('@playwright/test').Page} page
 */
async function seed(page) {
  await page.evaluate(
    async ({ tab, song }) => {
      /** @type {IDBDatabase} */
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('guitar-diary');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const tx = db.transaction(['tabs', 'songs'], 'readwrite');
      tx.objectStore('tabs').put(tab);
      tx.objectStore('songs').put(song);
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    },
    { tab: TAB, song: SONG },
  );
}

/** @param {import('@playwright/test').Page} page */
async function openSong(page) {
  await page.getByRole('button', { name: SONG.title }).click();
  await expect(page.getByRole('heading', { name: SONG.title })).toBeVisible();
}

/** @param {import('@playwright/test').Page} page @param {string} name */
const section = (page, name) => page.getByRole('navigation', { name: 'Розділи' }).getByRole('button', { name });

test('1. сторінка: офлайн відкривається з кешу SW — і перезавантаження, і новий перехід за адресою', async ({ page, context }) => {
  await installOnline(page);
  const fromNetwork = watchNetwork(page);
  await goOffline(context);

  await page.reload();
  await expect(page.locator('song-library table')).toBeVisible();
  // Будь-яка адреса застосунку офлайн віддає index.html (navigateFallback).
  await page.goto('/library');
  await expect(page.locator('song-library table')).toBeVisible();
  await section(page, 'Журнал').click();
  await expect(page.getByRole('heading', { name: 'Журнал' })).toBeVisible();
  // Рядок захисту сховища (persist під час запуску) — один із двох станів, а не «невідомий».
  await expect(page.locator('.storage-status')).toHaveAttribute('data-state', /^(persisted|denied)$/);
  expect(fromNetwork).toEqual([]);
});

test('2. IndexedDB і таб: пісня, такти й нотатка офлайн; нотатка лишається після перезавантаження', async ({ page, context }) => {
  await installOnline(page);
  await seed(page);
  await goOffline(context);

  await page.reload();
  await openSong(page);
  await expect(page.locator('tab-view button[data-bar]')).toHaveCount(4);
  await page.locator('tab-view button[data-bar="2"]').click();
  await page.getByRole('textbox', { name: 'Нотатка' }).fill('офлайн');
  await page.getByRole('button', { name: 'Додати нотатку' }).click();
  await expect(page.locator('ul.notes li[data-note-id]')).toHaveCount(1);

  await page.reload();
  await openSong(page);
  await expect(page.locator('ul.notes li[data-note-id]')).toContainText('офлайн');
});

test('3. worker pdfjs: імпорт офлайн — битий PDF дає «не вдалося прочитати», а не помилку завантаження worker-а', async ({ page, context }) => {
  await installOnline(page);
  await goOffline(context);
  await page.reload();
  await expect(page.locator('song-library table')).toBeVisible();

  // pdfjs читає файл лише у worker-і: якби worker не завантажився, була б помилка конфігурації чи мережі
  // (plan.md, «Знахідки» M2), а не «не вдалося прочитати».
  await page.getByLabel('Імпортувати таб').setInputFiles({ name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('це не PDF') });
  await expect(page.getByRole('alert')).toContainText('PDF не вдалося прочитати');
  // Worker справді з кешу: precache SW його містить (без `mjs` у globPatterns — ні, M13).
  const cached = await page.evaluate(async () => {
    const names = await caches.keys();
    const urls = (await Promise.all(names.map(async (n) => (await caches.open(n)).keys()))).flat().map((r) => r.url);
    return urls.some((u) => /\/assets\/pdf\.worker-[\w-]+\.mjs/.test(u));
  });
  expect(cached).toBe(true);
});

test('3а. worker pdfjs: імпорт «Мовчати.pdf» офлайн → пісня з рівнем (приватна фікстура)', async ({ page, context }) => {
  test.skip(!existsSync(MOVCHATY), 'немає приватних PDF у test/fixtures/private/pdf/');
  await installOnline(page);
  await goOffline(context);
  await page.reload();
  await page.getByLabel('Імпортувати таб').setInputFiles(MOVCHATY);
  await page.getByRole('button', { name: 'Зберегти' }).click();
  const row = page.locator('tbody tr[data-song-id]');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Мовчати');
});

test('4. AudioWorklet: тюнер офлайн чує A2 з фейкового мікрофона', async ({ page, context }) => {
  await installOnline(page);
  await goOffline(context);
  await page.reload();

  await section(page, 'Тюнер').click();
  await page.getByRole('button', { name: 'Увімкнути мікрофон' }).click();
  // Висоту рахує YIN у worklet-і: нота на екрані = worklet завантажився (з кешу — мережі немає).
  await expect(page.locator('.tuner-note')).toHaveText('A2');
  await expect(page.locator('.tuner-string')).toContainText('5-та струна');
});

test('smoke: метроном офлайн вмикається і вимикається', async ({ page, context }) => {
  await installOnline(page);
  await seed(page);
  await goOffline(context);
  await page.reload();
  await openSong(page);
  const toggle = page.locator('song-view .metronome-toggle');
  await toggle.click();
  await expect(toggle).toHaveText('Вимкнути метроном');
  await toggle.click();
  await expect(toggle).toHaveText('Метроном');
  // Жодне поле помилки на сторінці не має тексту (не лише перше з них).
  expect((await page.locator('[role="alert"]').allTextContents()).filter((t) => t.trim() !== '')).toEqual([]);
});
