// БД у кількох вкладках (ADR-0022, п. 5; «Знахідки» M5 і /code-review M8).
// Дві сторінки одного контексту = дві вкладки з тим самим IndexedDB. «Чужа» вкладка відкриває не застосунок,
// а порожню сторінку з того самого походження (підміна мережі Playwright): у ній немає коду застосунку,
// лише сирий IndexedDB. Підміна, а не справжній файл: і dev-сервер, і `vite preview` на невідомий шлях
// віддають index.html, тобто запустили б застосунок.
/* global indexedDB, window */
import { test, expect } from '@playwright/test';

const FOREIGN_PAGE = '/__foreign-tab';

/** @param {import('@playwright/test').Page} page */
async function openForeignTab(page) {
  await page.route(`**${FOREIGN_PAGE}`, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>інша вкладка</title>' }));
  await page.goto(FOREIGN_PAGE);
}

/**
 * Сира IndexedDB у «чужій» вкладці: відкрити БД застосунку на версії `version` без обробника versionchange
 * (як вкладка зі старим кодом) і тримати з'єднання у `window.heldDb`.
 * @param {import('@playwright/test').Page} page
 * @param {number} version
 * @param {boolean} withSongs створити `songs` (лише для версії 1: без нього застосунок не покаже бібліотеку)
 */
const holdDatabase = (page, version, withSongs) =>
  page.evaluate(
    ({ version, withSongs }) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('guitar-diary', version);
        open.onupgradeneeded = () => {
          if (withSongs) open.result.createObjectStore('songs', { keyPath: 'id' });
        };
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          Object.assign(window, { heldDb: open.result });
          resolve(undefined);
        };
      }),
    { version, withSongs },
  );

test('нова версія, а стара вкладка тримає БД: «Закрийте інші вкладки», після закриття застосунок стартує сам', async ({ context }) => {
  const old = await context.newPage();
  await openForeignTab(old);
  // Версія 1 — як вкладка з кодом до M8: обробника versionchange немає, тож оновлення до 2 заблоковано.
  await holdDatabase(old, 1, true);

  const page = await context.newPage();
  await page.goto('/');
  await expect(page.getByRole('alert').filter({ hasText: 'Закрийте інші вкладки' })).toBeVisible();
  await expect(page.locator('song-library')).toHaveCount(0);

  await old.evaluate(() => /** @type {IDBDatabase} */ (/** @type {any} */ (window).heldDb).close());
  await expect(page.locator('song-library table')).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: 'Закрийте інші вкладки' })).toHaveCount(0);
});

test('інша вкладка відкриває новішу версію: ця закриває БД і просить перезавантажити', async ({ context }) => {
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.locator('song-library table')).toBeVisible();

  const newer = await context.newPage();
  await openForeignTab(newer);
  // Виконається, лише якщо вкладка застосунку закрила з'єднання на versionchange.
  await holdDatabase(newer, 3, false);

  const notice = page.getByRole('alert').filter({ hasText: 'Застосунок оновився в іншій вкладці' });
  await expect(notice).toBeVisible();

  // Прибираємо «новішу» БД, щоб застосунок версії 2 міг відкритися знову, і перевіряємо кнопку.
  await newer.evaluate(
    () =>
      new Promise((resolve) => {
        /** @type {IDBDatabase} */ (/** @type {any} */ (window).heldDb).close();
        indexedDB.deleteDatabase('guitar-diary').onsuccess = () => resolve(undefined);
      }),
  );
  await notice.getByRole('button', { name: 'Перезавантажити' }).click();
  await expect(page.locator('song-library table')).toBeVisible();
  await expect(notice).toHaveCount(0);
});
