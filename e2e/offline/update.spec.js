// Оновлення застосунку посеред запису (M13, ADR-0029; `/code-review` M13, знахідки 1б і 2) на production-збірці
// з двома версіями. Версія 2 відрізняється лише `<meta name="build" content="v2">` в index.html: цього досить,
// щоб змінився precache-маніфест (а з ним sw.js) — і щоб тест бачив, на якій версії сторінка.
// Між збірками `vite preview` перезапускається на тому самому порту: він знає файли лише на момент старту.
// Перезавантаження сторінки тест помічає за позначкою у `window`: після перезавантаження її немає.
/* global document, indexedDB, window */
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, preview } from 'vite';

const PORT = 5196;
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const OUT = join(tmpdir(), 'guitar-diary-update-dist');
const TAB = JSON.parse(readFileSync(new URL('../../test/fixtures/tabs/the-last-of-us-bars-1-4.json', import.meta.url), 'utf8'));
const SONG = { id: 'song-tlou', title: 'The Last of Us', artist: 'Santaolalla', status: 'learning', level: 20, tabId: TAB.id, sourceFileId: `${TAB.sourceHash}.pdf`, createdAt: 1 };

test.use({
  baseURL: `http://localhost:${PORT}`,
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
});
test.describe.configure({ mode: 'serial' });

/** @param {string} version */
const buildVersion = (version) =>
  build({
    root: ROOT,
    logLevel: 'warn',
    build: { outDir: OUT, emptyOutDir: true },
    plugins: [{ name: 'build-mark', transformIndexHtml: (html) => html.replace('</head>', `<meta name="build" content="${version}"></head>`) }],
  });

/** @type {import('vite').PreviewServer | null} */
let server = null;
const serve = async () => {
  await server?.close();
  server = await preview({ root: ROOT, logLevel: 'warn', build: { outDir: OUT }, preview: { port: PORT, strictPort: true } });
};

test.beforeEach(async () => {
  test.setTimeout(180_000);
  await buildVersion('v1');
  await serve();
});

test.afterEach(async () => {
  await server?.close();
  server = null;
});

/** Версія сторінки; посеред перезавантаження — `null` (контекст сторінки знищено), і `expect.poll` питає знову. @param {import('@playwright/test').Page} page */
const version = (page) => page.evaluate(() => document.querySelector('meta[name="build"]')?.getAttribute('content')).catch(() => null);
/** @param {import('@playwright/test').Page} page */
const mark = (page) => page.evaluate(() => Object.assign(window, { notReloaded: true }));
/** @param {import('@playwright/test').Page} page */
const notReloaded = (page) => page.evaluate(() => 'notReloaded' in window);

/**
 * Застосунок v1 під контролем SW, з піснею в IndexedDB.
 * @param {import('@playwright/test').BrowserContext} context
 */
async function installV1(context) {
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.locator('song-library table')).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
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
      await new Promise((resolve) => (tx.oncomplete = resolve));
      db.close();
    },
    { tab: TAB, song: SONG },
  );
  await page.reload();
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  return page;
}

/** Секунди запису з «Іде запис: M:SS». @param {import('@playwright/test').Page} page */
async function recordedSeconds(page) {
  const [, m, sec] = /Іде запис: (\d+):(\d+)/.exec((await page.locator('.record-status').textContent()) ?? '') ?? [];
  return m === undefined ? -1 : Number(m) * 60 + Number(sec);
}

/** Запис іде далі ще щонайменше 3 с від цієї миті. @param {import('@playwright/test').Page} page */
async function keepsRecording(page) {
  const from = await recordedSeconds(page);
  expect(from).toBeGreaterThanOrEqual(0);
  await expect.poll(() => recordedSeconds(page), { timeout: 10_000 }).toBeGreaterThanOrEqual(from + 3);
}

/** Вкладка A: пісня відкрита, запис іде. @param {import('@playwright/test').Page} page */
async function startRecording(page) {
  await page.getByRole('button', { name: SONG.title }).click();
  await page.getByRole('button', { name: 'Записати' }).click();
  await expect(page.locator('.record-status')).toContainText('Іде запис: 0:01', { timeout: 10_000 });
}

/**
 * Збирає й віддає версію 2; вкладка `page` перевіряє оновлення SW — і всі вкладки бачать «Доступна нова версія».
 * @param {import('@playwright/test').Page[]} pages
 */
async function publishV2(...pages) {
  await buildVersion('v2');
  await serve();
  await pages[0].evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r?.update()));
  for (const page of pages) await expect(page.locator('.update-notice')).toContainText('Доступна нова версія', { timeout: 20_000 });
}

test('1б. запис у вкладці A, «Оновити» у вкладці B — B не перезавантажується до «Стоп» в A, потім обидві на v2', async ({ context }) => {
  const a = await installV1(context);
  const b = await context.newPage();
  await b.goto('/');
  await expect(b.locator('song-library table')).toBeVisible();
  await startRecording(a);
  await mark(a);
  await mark(b);
  await publishV2(b, a);

  await b.locator('.update-notice').getByRole('button', { name: 'Оновити' }).click();
  await expect(b.locator('.update-notice')).toContainText('Оновлення почнеться, щойно завершиться запис.');
  // Кілька секунд запису в A: ні A, ні B не перезавантажено, обидві ще на v1.
  await keepsRecording(a);
  expect(await notReloaded(b)).toBe(true);
  expect(await notReloaded(a)).toBe(true);
  expect(await version(b)).toBe('v1');

  await a.getByRole('button', { name: 'Стоп' }).click();
  // B вмикає нову версію і перезавантажується; A (запису вже немає) — теж.
  await expect.poll(() => version(b), { timeout: 20_000 }).toBe('v2');
  await expect.poll(() => version(a), { timeout: 20_000 }).toBe('v2');
  // Запис з A збережено завершеним.
  await a.getByRole('button', { name: SONG.title }).click();
  await expect(a.locator('.recordings li[data-recording-id]')).toHaveCount(1);
  await expect(a.locator('.recording-recovered')).toHaveCount(0);
});

test('2. нова версія взяла сторінку під контроль посеред запису (в обхід «Оновити») — вкладка перезавантажується лише після «Стоп»', async ({ context }) => {
  const a = await installV1(context);
  await startRecording(a);
  await mark(a);
  await publishV2(a);

  // Інша вкладка (стара версія чи інший механізм) вмикає нову версію напряму.
  const b = await context.newPage();
  await b.goto('/');
  await b.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r?.waiting?.postMessage({ type: 'SKIP_WAITING' })));

  await expect(a.locator('.update-notice')).toContainText('Сторінка перезавантажиться, щойно завершиться запис.', { timeout: 20_000 });
  await keepsRecording(a);
  // Без `onNeedReload` плагін перезавантажив би сторінку одразу — і обірвав запис.
  expect(await notReloaded(a)).toBe(true);

  await a.getByRole('button', { name: 'Стоп' }).click();
  await expect.poll(() => version(a), { timeout: 20_000 }).toBe('v2');
  await a.getByRole('button', { name: SONG.title }).click();
  await expect(a.locator('.recordings li[data-recording-id]')).toHaveCount(1);
  await expect(a.locator('.recording-recovered')).toHaveCount(0);
});
