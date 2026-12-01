// M11: спроба «слухаю» → журнал занять (IndexedDB `sessions`) → екран «Журнал» (spec F15, ADR-0026).
// Сервіси збирає справжній compose зі справжнім IndexedDB застосунку; підмінено лише мікрофон (тест «грає» ноти
// кадрами) і сховище файлів (воно тут не потрібне). Екран «Журнал» відкривається кнопкою в навігації застосунку,
// тобто читає ту саму БД власними сервісами з main.js — так перевіряється, що спробу справді записано, а не лише
// показано. Таб — публічна фікстура (такти 1–4 The Last of Us), тож тест іде і в CI.
// Тіла page.evaluate виконуються в браузері, тому браузерні глобальні імена оголошено явно.
/* global document, window */
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const TAB = JSON.parse(readFileSync(new URL('../test/fixtures/tabs/the-last-of-us-bars-1-4.json', import.meta.url), 'utf8'));
const SONG = { id: 'song-tlou', title: 'The Last of Us', artist: 'Santaolalla', status: 'learning', level: 20, tabId: TAB.id, sourceFileId: `${TAB.sourceHash}.pdf`, createdAt: 1 };

/**
 * Кладе пісню й таб в IndexedDB застосунку і відкриває <song-view> із сервісами справжнього compose
 * на імітованому мікрофоні. У вікні — `__play(назва)`.
 * @param {import('@playwright/test').Page} page
 */
async function mountSong(page) {
  await page.evaluate(
    async ({ tab, song }) => {
      const { openRecordStores } = await import('/src/adapters/indexeddb/indexeddb-stores.js');
      const { createMemoryFileStore } = await import('/src/adapters/memory/memory-stores.js');
      const { createIntlCalendar } = await import('/src/adapters/system.js');
      const { createIntervalWaker, createWebAudioClock } = await import('/src/adapters/audio/web-audio-metronome.js');
      const { compose } = await import('/src/app/compose.js');
      const { LISTEN_TOLERANCES } = await import('/src/domain/listening.js');
      const { midiToHz, noteNameToMidi } = await import('/src/domain/pitch.js');
      const { stores } = await openRecordStores();
      await stores.tabs.writer.put(tab);
      await stores.songs.writer.put(song);
      /** @type {Set<(e: { hz: number, confidence: number, t: number }) => void>} */
      const active = new Set();
      let t = 0;
      /** @param {string} name */
      /** @type {any} */ (window).__play = (name) => {
        for (let i = 0; i < LISTEN_TOLERANCES.minFrames; i += 1) {
          for (const listener of active) listener({ hz: midiToHz(noteNameToMidi(name)), confidence: 0.99, t: (t += 21) });
        }
        t += 300;
      };
      const services = compose({
        records: stores,
        files: { sources: createMemoryFileStore(), recordings: createMemoryFileStore() },
        tabSources: {},
        validator: { validate: () => ({ ok: false, errors: [] }) },
        pitchStream: {
          async start(/** @type {(e: { hz: number, confidence: number, t: number }) => void} */ onPitch) {
            active.add(onPitch);
            return { stop: async () => void active.delete(onPitch) };
          },
        },
        audioClock: createWebAudioClock(),
        waker: createIntervalWaker(),
        hasher: { sha256: async () => '' },
        clock: { now: () => Date.now() },
        calendar: createIntlCalendar(),
        ids: { newId: () => crypto.randomUUID() },
      });
      /** @type {any} */ (window).__services = services;
      const view = /** @type {any} */ (document.createElement('song-view'));
      view.services = services;
      view.songId = song.id;
      document.getElementById('app')?.replaceChildren(view);
    },
    { tab: TAB, song: SONG },
  );
  await expect(page.locator('tab-view button[data-bar]')).toHaveCount(4);
}

/** Ноти такту в порядку подій (перша обов'язкова висота кожної). @param {import('@playwright/test').Page} page @param {number} bar */
const barNotes = (page, bar) =>
  page.evaluate(
    async ({ tab, bar }) => {
      const { expectedSequence } = await import('/src/domain/listening.js');
      const { midiToNoteName } = await import('/src/domain/pitch.js');
      return expectedSequence(tab, { fromBar: bar, toBar: bar }).map((e) => midiToNoteName(e.required[0]));
    },
    { tab: TAB, bar },
  );

const nav = (/** @type {import('@playwright/test').Page} */ page) => page.getByRole('navigation', { name: 'Розділи' });

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('song-library')).toBeVisible();
});

test('журнал порожній — підказка, як з\'являються заняття; кнопка «Журнал» стає поточним розділом', async ({ page }) => {
  await nav(page).getByRole('button', { name: 'Журнал' }).click();
  await expect(nav(page).getByRole('button', { name: 'Журнал' })).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.journal-empty')).toContainText('Занять ще немає');
});

test('спроба «слухаю» → запис у журналі зі статистикою, і він лишається після перезавантаження', async ({ page }) => {
  await mountSong(page);
  // Такт 4 цілком: фрагмент пройдено, мікрофон вимикається сам.
  await page.locator('tab-view button[data-bar="4"]').click();
  await page.getByRole('button', { name: 'Слухаю' }).click();
  await expect(page.getByRole('button', { name: 'Стоп' })).toBeVisible();
  for (const n of await barNotes(page, 4)) await page.evaluate((x) => /** @type {any} */ (window).__play(x), n);
  await expect(page.locator('.listen-accuracy')).toHaveText('100 %');
  await expect(page.locator('.listen-journal')).toHaveText('Спробу записано в журнал.');

  // Друга спроба — такт 2 з пропуском і зайвою нотою, зупинена «Стоп».
  await page.locator('tab-view button[data-bar="2"]').click();
  await page.getByRole('button', { name: 'Слухаю' }).click();
  await expect(page.getByRole('button', { name: 'Стоп' })).toBeVisible();
  const bar2 = await barNotes(page, 2);
  await page.evaluate((x) => /** @type {any} */ (window).__play(x), bar2[0]);
  await page.evaluate(() => /** @type {any} */ (window).__play('C#2'));
  await page.getByRole('button', { name: 'Стоп' }).click();
  await expect(page.locator('.listen-journal')).toHaveText('Спробу записано в журнал.');

  for (const reload of [false, true]) {
    if (reload) {
      await page.reload();
      await expect(page.locator('song-library')).toBeVisible();
    }
    await nav(page).getByRole('button', { name: 'Журнал' }).click();
    await expect(page.locator('.journal-attempts')).toHaveText('2');
    await expect(page.locator('.journal-days')).toHaveText('1');
    const row = page.locator(`.journal-songs tr[data-song-id="${SONG.id}"]`);
    await expect(row).toContainText('The Last of Us');
    await expect(row.locator('.journal-best')).toHaveText('100 %');
    // Новіші спроби першими: спершу такт 2 (з помилками), потім такт 4.
    const entries = page.locator('.journal-entries li');
    await expect(entries).toHaveCount(2);
    await expect(entries.nth(0)).toContainText('такти 2');
    await expect(entries.nth(0)).toContainText('помилок 1');
    await expect(entries.nth(1)).toContainText('такти 4');
    await expect(entries.nth(1).locator('.journal-accuracy')).toHaveText('точність 100 %');
    await expect(entries.nth(1)).toContainText('без метронома'); // ADR-0027: метроном не вмикали
  }
});

test('«Слухаю → Стоп» без жодної ноти — у журнал не записано', async ({ page }) => {
  await mountSong(page);
  await page.getByRole('button', { name: 'Слухаю' }).click();
  await page.getByRole('button', { name: 'Стоп' }).click();
  await expect(page.locator('.listen-journal')).toHaveText('Жодної ноти не почуто — у журнал не записано.');
  await nav(page).getByRole('button', { name: 'Журнал' }).click();
  await expect(page.locator('.journal-empty')).toBeVisible();
});

// Перехід у «Журнал» посеред гри, без «Стоп»: <song-view> зупиняє спробу з disconnectedCallback, а журнал
// одразу читає. Ті самі сервіси, що в <song-view> (як у застосунку). Без очікування `settled` у Progress
// журнал прочитався б до запису спроби (`/code-review` M11).
test('перехід у журнал посеред гри — щойно зіграну спробу видно одразу', async ({ page }) => {
  await mountSong(page);
  await page.locator('tab-view button[data-bar="2"]').click();
  await page.getByRole('button', { name: 'Слухаю' }).click();
  await expect(page.getByRole('button', { name: 'Стоп' })).toBeVisible();
  await page.evaluate((x) => /** @type {any} */ (window).__play(x), (await barNotes(page, 2))[0]);
  await page.evaluate(() => {
    const journal = /** @type {any} */ (document.createElement('session-journal'));
    journal.services = /** @type {any} */ (window).__services;
    document.getElementById('app')?.replaceChildren(journal);
  });
  await expect(page.locator('.journal-attempts')).toHaveText('1');
  await expect(page.locator('.journal-entries li')).toContainText('такти 2');
});
