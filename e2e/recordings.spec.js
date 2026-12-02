// M12: запис гри частинами (spec F13, F14, F17; ADR-0028) у справжньому застосунку (main.js): MediaRecorder,
// OPFS, IndexedDB, Web Locks. Фейковий мікрофон Chrome без файлу дає синтетичний сигнал, тож тест не потребує
// приватних фікстур і йде в CI. Пісня — публічна фікстура (такти 1–4 The Last of Us), кладеться в IndexedDB
// застосунку до його старту.
// «Закрити вкладку» — `page.close()` без «Стоп»: MediaRecorder гине разом зі сторінкою, а OPFS і IndexedDB лишаються
// в контексті браузера. Нова вкладка того самого контексту — як повторне відкриття застосунку.
/* global AudioContext, window, document */
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const TAB = JSON.parse(readFileSync(new URL('../test/fixtures/tabs/the-last-of-us-bars-1-4.json', import.meta.url), 'utf8'));
const SONG = { id: 'song-tlou', title: 'The Last of Us', artist: 'Santaolalla', status: 'learning', level: 20, tabId: TAB.id, sourceFileId: `${TAB.sourceHash}.pdf`, createdAt: 1 };

test.use({ launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] } });

/** @param {import('@playwright/test').Page} page */
async function seedSong(page) {
  await page.goto('/');
  await page.evaluate(
    async ({ tab, song }) => {
      const { openRecordStores } = await import('/src/adapters/indexeddb/indexeddb-stores.js');
      const { stores, close } = await openRecordStores();
      await stores.tabs.writer.put(tab);
      await stores.songs.writer.put(song);
      close();
    },
    { tab: TAB, song: SONG },
  );
}

/** Відкриває застосунок і пісню з бібліотеки. @param {import('@playwright/test').Page} page */
async function openSong(page) {
  await page.goto('/');
  await page.locator(`tr[data-song-id="${SONG.id}"]`).getByRole('button', { name: SONG.title }).click();
  await expect(page.locator('song-recordings')).toBeVisible();
}

/**
 * Метадані записів і файли OPFS `/recordings` — як їх бачить сховище застосунку. Читає лише після того, як
 * застосунок завершив відновлення (позначка на <html> з main.js): інакше тест міг застати відновлення посеред
 * роботи. Тимчасових swap-файлів Chrome (`*.crswap`, поки йде дописування) адаптер не показує.
 * @param {import('@playwright/test').Page} page
 */
const storage = async (page) => {
  await page.locator('html[data-recordings-recovered]').waitFor({ state: 'attached' });
  return page.evaluate(async (songId) => {
    const { openRecordStores } = await import('/src/adapters/indexeddb/indexeddb-stores.js');
    const { openOpfsFileStore, RECORDINGS_FOLDER } = await import('/src/adapters/opfs/opfs-file-store.js');
    const { stores, close } = await openRecordStores();
    const meta = await stores.recordings.reader.listBySong(songId);
    close();
    const files = await openOpfsFileStore(RECORDINGS_FOLDER);
    const names = await files.reader.list();
    const sizes = Object.fromEntries(await Promise.all(names.map(async (n) => [n, (await files.reader.read(n))?.size ?? 0])));
    return { meta, sizes };
  }, SONG.id);
};

/**
 * Тривалість звуку файлу запису за декодуванням (не за метаданими): так видно, що з частин справді склався
 * файл, який браузер може відтворити.
 * @param {import('@playwright/test').Page} page
 * @param {string} name
 */
const decodedSeconds = (page, name) =>
  page.evaluate(async (fileName) => {
    const { openOpfsFileStore, RECORDINGS_FOLDER } = await import('/src/adapters/opfs/opfs-file-store.js');
    const blob = await (await openOpfsFileStore(RECORDINGS_FOLDER)).reader.read(fileName);
    if (!blob) return 0;
    const context = new AudioContext();
    try {
      return (await context.decodeAudioData(await blob.arrayBuffer())).duration;
    } finally {
      await context.close();
    }
  }, name);

test('закрили вкладку посеред запису → відкрили знову → запис відновлено, відтворюється', async ({ context, page }) => {
  await seedSong(page);
  await openSong(page);
  await page.getByRole('button', { name: 'Записати' }).click();
  await expect(page.locator('.record-status')).toContainText('Іде запис');
  // Чекаємо щонайменше три частини: метадані оновлюються після кожної дописаної.
  await expect.poll(async () => (await storage(page)).meta[0]?.durationMs ?? 0, { timeout: 15_000 }).toBeGreaterThanOrEqual(3000);
  const before = await storage(page);
  expect(before.meta).toHaveLength(1);
  expect(before.meta[0].finalized).toBe(false);
  const { id, file } = before.meta[0];

  // Вкладку закрито без «Стоп» і без beforeunload.
  await page.close({ runBeforeUnload: false });

  const again = await context.newPage();
  // Позначку «живий» браузер відпускає, коли сторінку знищено; чекаємо цього на сторінці того самого походження
  // без застосунку, щоб відновлення не пропустило запис як живий.
  await again.goto('/src/domain/recordings.js');
  await expect.poll(() => again.evaluate(async () => (await navigator.locks.query()).held?.length ?? 0)).toBe(0);
  await openSong(again);

  const item = again.locator(`li[data-recording-id="${id}"]`);
  await expect(item).toBeVisible();
  await expect(item.locator('.recording-recovered')).toHaveText('відновлено');
  await expect(item.locator('.recording-duration')).toHaveText(/^0:0[3-9]$/);
  const after = await storage(again);
  expect(after.meta[0]).toMatchObject({ id, finalized: true, recovered: true });
  expect(after.sizes[file]).toBeGreaterThan(0);
  // Звук справді в файлі: декодується щонайменше стільки, скільки встигли записати частинами.
  expect(await decodedSeconds(again, file)).toBeGreaterThanOrEqual(2.5);

  await item.getByRole('button', { name: /^Прослухати/ }).click();
  const audio = item.locator('audio');
  await expect(audio).toBeVisible();
  await expect.poll(() => audio.evaluate((el) => /** @type {HTMLAudioElement} */ (el).readyState)).toBeGreaterThanOrEqual(2);
  expect(await audio.evaluate((el) => /** @type {HTMLAudioElement} */ (el).error)).toBeNull();
});

test('записати → «Стоп» → у списку за днями → прослухати → видалити (зникає й з OPFS)', async ({ page }) => {
  await seedSong(page);
  await openSong(page);
  await expect(page.locator('.recordings')).toContainText('Записів ще немає.');
  await page.getByRole('button', { name: 'Записати' }).click();
  await expect(page.locator('.record-status')).toContainText('Іде запис: 0:02', { timeout: 10_000 });
  await page.getByRole('button', { name: 'Стоп' }).click();
  await expect(page.locator('.record-status')).toHaveText(/^Записано 0:0[2-4]\.$/);

  const { meta, sizes } = await storage(page);
  expect(meta).toHaveLength(1);
  expect(meta[0].finalized).toBe(true);
  expect(meta[0].recovered).toBeUndefined();
  const item = page.locator(`li[data-recording-id="${meta[0].id}"]`);
  await expect(item.locator('.recording-recovered')).toHaveCount(0);
  // День — заголовок групи; ключ дня той самий, що дає Calendar застосунку.
  const today = await page.evaluate(async (at) => (await import('/src/adapters/system.js')).createIntlCalendar().dayOf(at), meta[0].startedAt);
  await expect(page.locator(`.recordings-day[data-day="${today}"] li`)).toHaveCount(1);
  expect(await decodedSeconds(page, meta[0].file)).toBeGreaterThanOrEqual(1.5);
  expect(Object.keys(sizes)).toEqual([meta[0].file]);

  await item.getByRole('button', { name: /^Прослухати/ }).click();
  await expect.poll(() => item.locator('audio').evaluate((el) => /** @type {HTMLAudioElement} */ (el).readyState)).toBeGreaterThanOrEqual(2);

  page.once('dialog', (dialog) => dialog.accept());
  await item.getByRole('button', { name: /^Видалити/ }).click();
  await expect(item).toHaveCount(0);
  await expect(page.locator('.recordings')).toContainText('Записів ще немає.');
  await page.reload();
  await openSong(page);
  await expect(page.locator('.recordings')).toContainText('Записів ще немає.');
  expect(await storage(page)).toEqual({ meta: [], sizes: {} });
});

test('скасоване підтвердження видалення лишає запис; вихід з пісні посеред запису зберігає його', async ({ page }) => {
  await seedSong(page);
  await openSong(page);
  await page.getByRole('button', { name: 'Записати' }).click();
  await expect(page.locator('.record-status')).toContainText('Іде запис: 0:01', { timeout: 10_000 });
  await page.getByRole('button', { name: '← До бібліотеки' }).click();
  // Зупинка з disconnectedCallback: чекаємо, поки запис завершиться у сховищі.
  await expect.poll(async () => (await storage(page)).meta[0]?.finalized).toBe(true);
  await openSong(page);
  const item = page.locator('.recordings-list li');
  await expect(item).toHaveCount(1);
  page.once('dialog', (dialog) => dialog.dismiss());
  await item.getByRole('button', { name: /^Видалити/ }).click();
  await expect(item).toHaveCount(1);
  expect((await storage(page)).meta).toHaveLength(1);
});

test('мікрофон від\'єднано посеред запису (трек `ended`) → запис зупинено сам, збережено, причина на екрані', async ({ page }) => {
  // Треки мікрофона застосунку — у вікні, щоб «від'єднати» їх подією `ended` (track.stop() її не дає).
  await page.addInitScript(() => {
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    /** @type {any} */ (window).__tracks = [];
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await original(constraints);
      /** @type {any} */ (window).__tracks.push(...stream.getAudioTracks());
      return stream;
    };
  });
  await seedSong(page);
  await openSong(page);
  await page.getByRole('button', { name: 'Записати' }).click();
  await expect(page.locator('.record-status')).toContainText('Іде запис: 0:02', { timeout: 10_000 });
  await page.evaluate(() => /** @type {any} */ (window).__tracks.forEach((/** @type {MediaStreamTrack} */ t) => t.dispatchEvent(new Event('ended'))));
  await expect(page.locator('.record-error')).toContainText('Мікрофон від’єднано — запис зупинено');
  await expect(page.getByRole('button', { name: 'Записати' })).toBeVisible();
  await expect(page.locator('.record-status')).toHaveText(/^Записано 0:0[2-4]\.$/);
  const { meta } = await storage(page);
  expect(meta).toHaveLength(1);
  expect(meta[0].finalized).toBe(true);
  await expect(page.locator(`li[data-recording-id="${meta[0].id}"]`)).toBeVisible();
  expect(await decodedSeconds(page, meta[0].file)).toBeGreaterThanOrEqual(1.5);
});

test('позначка «живий» не взялася за тайм-аут → hold відхиляється, а не чекає вічно', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { createWebLocks } = await import('/src/adapters/system.js');
    const locks = createWebLocks({ timeoutMs: 200 });
    const release = await locks.hold('guitar-diary:test-lock');
    const t0 = performance.now();
    const second = await locks.hold('guitar-diary:test-lock').then(
      () => 'взялася',
      (/** @type {Error} */ error) => error.name,
    );
    const waited = performance.now() - t0;
    release();
    // Браузер відпускає замок асинхронно, після виконання колбеку запиту.
    await new Promise((r) => setTimeout(r, 50));
    return { second, waited, heldAfter: await locks.isHeld('guitar-diary:test-lock') };
  });
  expect(result.second).toBe('TimeoutError');
  expect(result.waited).toBeLessThan(2000);
  expect(result.heldAfter).toBe(false);
});

// ---- Гонки в UI записів (CLAUDE.md, правило 11): <song-recordings> на фейковому сервісі Record, ----
// ---- відповіді якого тест відпускає в потрібному порядку. Без лічильників поколінь обидва тести падають. ----

/**
 * Монтує <song-recordings> із фейковим Record: `list` і `start` повертають проміси, які тест відпускає сам
 * (`window.__release(kind, index, value)`); `window.__calls` — що викликано.
 * @param {import('@playwright/test').Page} page
 */
async function mountFakeRecordings(page) {
  await page.goto('/');
  // Застосунок монтує бібліотеку в #app; фейковий компонент — в окремий контейнер, щоб старт застосунку його не затер.
  await expect(page.locator('song-library')).toBeVisible();
  await page.evaluate(async () => {
    await import('/src/ui/song-recordings.js');
    /** @type {Record<string, { resolve: (v: unknown) => void }[]>} */
    const pending = { list: [], start: [] };
    const calls = { list: 0, start: 0, stop: 0, stopWhileActive: 0 };
    let active = false;
    /** @param {'list' | 'start'} kind */
    const deferred = (kind) => new Promise((resolve) => pending[kind].push({ resolve }));
    const record = {
      list: () => (calls.list++, deferred('list')),
      start: (/** @type {string} */ _songId, /** @type {{ onEnded?: (r: unknown) => void }} */ options = {}) => {
        calls.start++;
        /** @type {any} */ (window).__onEnded = options.onEnded;
        return deferred('start').then((v) => ((active = true), v));
      },
      stop: async () => {
        calls.stop++;
        if (active) calls.stopWhileActive++;
        active = false;
        return null;
      },
      audio: async () => undefined,
      delete: async () => {},
    };
    Object.assign(window, {
      __calls: calls,
      __isActive: () => active,
      __release: (/** @type {'list' | 'start'} */ kind, /** @type {number} */ index, /** @type {unknown} */ value) => pending[kind][index].resolve(value),
    });
    const el = /** @type {any} */ (document.createElement('song-recordings'));
    el.services = { record };
    el.songId = 'song';
    const box = document.createElement('div');
    box.id = 'fake-recordings';
    box.append(el);
    document.body.append(box);
  });
}

/** Група одного дня з одним записом. @param {string} id */
const dayWith = (id) => [{ day: '2026-12-02', recordings: [{ id, songId: 'song', startedAt: Date.UTC(2026, 11, 2, 10), durationMs: 1000, file: `${id}.webm`, finalized: true }] }];

test('UI записів: старіша відповідь списку не перезаписує новішу (лічильник поколінь)', async ({ page }) => {
  await mountFakeRecordings(page);
  // Перше читання — з connectedCallback; друге — оновлення (наприклад, після «Стоп» чи видалення).
  // Не чекаємо: відповідь на це читання тест відпускає нижче.
  await page.evaluate(() => void (/** @type {any} */ (document.querySelector('#fake-recordings song-recordings')).refresh()));
  await page.evaluate((v) => /** @type {any} */ (window).__release('list', 1, v), dayWith('new'));
  await expect(page.locator('#fake-recordings li[data-recording-id="new"]')).toBeVisible();
  await page.evaluate((v) => /** @type {any} */ (window).__release('list', 0, v), dayWith('old'));
  // Старіша відповідь прийшла пізніше — екран лишається з новою.
  await page.waitForTimeout(100);
  await expect(page.locator('#fake-recordings li[data-recording-id="new"]')).toBeVisible();
  await expect(page.locator('#fake-recordings li[data-recording-id="old"]')).toHaveCount(0);
});

test('UI записів: вийшли з пісні, поки вмикався мікрофон → запис, що почався пізніше, зупинено (лічильник поколінь)', async ({ page }) => {
  await mountFakeRecordings(page);
  await page.locator('#fake-recordings').getByRole('button', { name: 'Записати' }).click();
  // Мікрофон ще вмикається — виходимо з пісні (елемент прибрано з DOM).
  await page.evaluate(() => document.querySelector('#fake-recordings song-recordings')?.remove());
  await page.evaluate(() => /** @type {any} */ (window).__release('start', 0, { id: 'late', startedAt: 0 }));
  await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).__calls.stopWhileActive)).toBe(1);
  expect(await page.evaluate(() => /** @type {any} */ (window).__isActive())).toBe(false);
});

test('UI записів: запис скінчився сам ще до того, як старт дочекався відповіді → кнопка знову працює', async ({ page }) => {
  await mountFakeRecordings(page);
  const button = page.locator('#fake-recordings').getByRole('button', { name: 'Записати' });
  await button.click();
  // Мікрофон «від'єднано» раніше, ніж UI отримав результат старту.
  await page.evaluate(() => /** @type {any} */ void (window).__onEnded({ recording: null, error: Object.assign(new Error('x'), { name: 'NotReadableError' }) }));
  await page.evaluate(() => /** @type {any} */ (window).__release('start', 0, { id: 'gone', startedAt: 0 }));
  await expect(page.locator('#fake-recordings .record-error')).toContainText('Мікрофон від’єднано');
  await expect(button).toBeEnabled();
  await button.click();
  await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).__calls.start)).toBe(2);
});
