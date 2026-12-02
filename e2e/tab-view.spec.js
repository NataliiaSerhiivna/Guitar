// M7: перегляд табу тактами (ADR-0023), виділення тактів і нотатки (spec F3, F5) на справжніх адаптерах.
// Публічні тести кладуть у IndexedDB таб з публічної фікстури (такти 1–4 The Last of Us) і пісню до нього,
// тож ідуть і в CI. Приватний тест імпортує «Мовчати.pdf» і відкриває його (без PDF пропускається).
// Тіла page.evaluate виконуються в браузері, тому браузерні глобальні імена оголошено явно.
/* global document, getComputedStyle, indexedDB */
import { test, expect } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const TAB = JSON.parse(readFileSync(new URL('../test/fixtures/tabs/the-last-of-us-bars-1-4.json', import.meta.url), 'utf8'));
const SONG = { id: 'song-tlou', title: 'The Last of Us', artist: 'Santaolalla', status: 'learning', level: 20, tabId: TAB.id, sourceFileId: `${TAB.sourceHash}.pdf`, createdAt: 1 };
const ATTACHMENT = { id: 'song-rushnyk', title: 'Пісня про рушник', artist: '', status: 'imported', sourceFileId: 'abc.pdf', createdAt: 2 };
const MOVCHATY = fileURLToPath(new URL('../test/fixtures/private/pdf/Мовчати.pdf', import.meta.url));

/**
 * Кладе таб і пісні прямо в IndexedDB застосунку (БД уже створив застосунок при першому відкритті).
 * @param {import('@playwright/test').Page} page
 */
async function seed(page) {
  await page.evaluate(
    async ({ tab, songs }) => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('guitar-diary');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const tx = db.transaction(['tabs', 'songs'], 'readwrite');
      tx.objectStore('tabs').put(tab);
      for (const song of songs) tx.objectStore('songs').put(song);
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    },
    { tab: TAB, songs: [SONG, ATTACHMENT] },
  );
  await page.reload();
}

/** @param {import('@playwright/test').Page} page @param {string} title */
async function openSong(page, title) {
  await page.getByRole('button', { name: title }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
}

/** Кнопка такту всередині Shadow DOM <tab-view> (локатори Playwright проходять крізь відкритий shadowRoot). */
const bar = (/** @type {import('@playwright/test').Page} */ page, /** @type {number} */ n) => page.locator(`tab-view button[data-bar="${n}"]`);

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('song-library table')).toBeVisible();
  await seed(page);
});

test('такти видно: 4 такти, ноти на своїх струнах, номери тактів', async ({ page }) => {
  await openSong(page, SONG.title);
  await expect(page.locator('tab-view button[data-bar]')).toHaveCount(4);
  // Такт 1, подія 0 — акорд: 3 на 1-й струні і 0 на 6-й.
  await expect(bar(page, 1).locator('[data-event="0"] [data-string="1"] text')).toHaveText('3');
  await expect(bar(page, 1).locator('[data-event="0"] [data-string="6"] text')).toHaveText('0');
  await expect(bar(page, 2).locator('svg')).toBeVisible();
});

test('кольори в Shadow DOM <tab-view> — з tokens.css', async ({ page }) => {
  await openSong(page, SONG.title);
  const [fill, text] = await page.evaluate(() => {
    const fret = /** @type {Element} */ (document.querySelector('tab-view')?.shadowRoot?.querySelector('.fret'));
    return [getComputedStyle(fret).fill, getComputedStyle(document.documentElement).getPropertyValue('--color-text').trim()];
  });
  const rgb = `rgb(${[1, 3, 5].map((i) => parseInt(text.slice(i, i + 2), 16)).join(', ')})`;
  expect(fill).toBe(rgb);
});

test('виділення: клік — такт, Shift+клік — діапазон', async ({ page }) => {
  await openSong(page, SONG.title);
  await bar(page, 2).click();
  await bar(page, 4).click({ modifiers: ['Shift'] });
  for (const [n, pressed] of [[1, 'false'], [2, 'true'], [3, 'true'], [4, 'true']]) await expect(bar(page, Number(n))).toHaveAttribute('aria-pressed', String(pressed));
  await expect(page.getByRole('status').filter({ hasText: 'Виділено' })).toHaveText('Виділено: такти 2–4');
});

test('виділення з клавіатури: Enter — такт, Shift+Enter — діапазон; лади є в описі для скрінрідера', async ({ page }) => {
  await openSong(page, SONG.title);
  await bar(page, 2).focus();
  await page.keyboard.press('Enter');
  await bar(page, 4).focus();
  await page.keyboard.press('Shift+Enter');
  for (const [n, pressed] of [[1, 'false'], [2, 'true'], [3, 'true'], [4, 'true']]) await expect(bar(page, Number(n))).toHaveAttribute('aria-pressed', String(pressed));
  await expect(bar(page, 1)).toHaveAttribute('aria-description', /^3 на 1-й \+ 0 на 6-й, 0 на 2-й, 0 на 3-й/);
});

// Правило 11 CLAUDE.md: відповіді двох одночасних refreshNotes приходять не по черзі — на екрані лишається новіша.
// Сервіс підмінено в браузері, тож порядок відповідей задає тест. Падає, якщо прибрати лічильник generation.
test('нотатки: старіша відповідь списку не перезаписує новішу (лічильник поколінь)', async ({ page }) => {
  const shown = await page.evaluate(async (tab) => {
    /** @type {((v: unknown[]) => void)[]} */
    const pending = [];
    const note = { id: 'n1', songId: 's', fromBar: 1, toBar: 1, text: 'новіша' };
    const services = {
      manageSongs: {
        openSong: async () => ({ song: { id: 's', title: 'T', artist: '' }, tab, notes: [] }),
        listNotes: () => new Promise((resolve) => pending.push(resolve)),
      },
    };
    const view = /** @type {any} */ (document.createElement('song-view'));
    view.services = services;
    view.songId = 's';
    document.body.append(view);
    await new Promise((r) => setTimeout(r, 50));
    const older = view.refreshNotes();
    const newer = view.refreshNotes();
    pending[1]([note]);
    await newer;
    pending[0]([]);
    await older;
    const text = view.querySelector('ul.notes').textContent;
    // Не view.remove(): у SongView є власний метод remove(id) — видалення нотатки, він перекриває Element.remove,
    // тож елемент лишався б на сторінці, а фейковий сервіс без deleteNote давав би необроблену відмову.
    view.parentNode.removeChild(view);
    return { text, detached: !document.querySelector('song-view') };
  }, TAB);
  expect(shown.text).toContain('новіша');
  expect(shown.detached).toBe(true);
});

// Правило 11: два відкриття одного <song-view> (вийшли з пісні й повернулися, поки пісня читалася), відповіді не по черзі.
// Старіша, що прийшла пізніше, не будує екрана і не чіпає спільного метронома. Падає, якщо прибрати loadGeneration.
test('відкриття пісні: старіша відповідь openSong не будує екрана і не змінює темпу метронома (лічильник поколінь)', async ({ page }) => {
  const result = await page.evaluate(async (tab) => {
    /** @type {((v: unknown) => void)[]} */
    const pending = [];
    /** @type {unknown[]} */
    const useTab = [];
    let subscribers = 0;
    const services = {
      manageSongs: { openSong: () => new Promise((resolve) => pending.push(resolve)), listNotes: async () => [] },
      metronome: {
        useTab: (/** @type {{ tempo?: number }} */ t) => (useTab.push(t.tempo), { bpm: t.tempo ?? 90, assumed: false }),
        status: () => ({ running: false, percent: 100, baseBpm: 90, bpm: 90 }),
        subscribe: () => ((subscribers += 1), () => void (subscribers -= 1)),
        stop: async () => {},
        configure: () => {},
      },
    };
    const view = /** @type {any} */ (document.createElement('song-view'));
    view.services = services;
    view.songId = 's';
    document.body.append(view);
    view.parentNode.removeChild(view);
    document.body.append(view);
    const opened = (/** @type {string} */ title, /** @type {number} */ tempo) => ({ song: { id: 's', title, artist: '' }, tab: { ...tab, tempo }, notes: [] });
    pending[1](opened('новіша', 120));
    await new Promise((r) => setTimeout(r, 50));
    pending[0](opened('старіша', 60));
    await new Promise((r) => setTimeout(r, 50));
    const title = view.querySelector('h2')?.textContent;
    view.parentNode.removeChild(view);
    return { title, useTab, subscribersAfterLeave: subscribers };
  }, TAB);
  expect(result).toEqual({ title: 'новіша', useTab: [120], subscribersAfterLeave: 0 });
});

test('без сервісу записів <song-view> не показує текст «null» (з табом і для вкладення)', async ({ page }) => {
  const texts = await page.evaluate(async (tab) => {
    /** @param {unknown} openedTab */
    const mount = async (openedTab) => {
      const view = /** @type {any} */ (document.createElement('song-view'));
      view.services = { manageSongs: { openSong: async () => ({ song: { id: 's', title: 'T', artist: '' }, tab: openedTab, notes: [] }), listNotes: async () => [] } };
      view.songId = 's';
      document.body.append(view);
      await new Promise((r) => setTimeout(r, 50));
      // Текстові вузли — прямі діти <song-view>: саме туди replaceChildren поклав би «null».
      const own = [...view.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent);
      view.parentNode.removeChild(view);
      return own;
    };
    return { withTab: await mount(tab), attachment: await mount(null) };
  }, TAB);
  expect(texts).toEqual({ withTab: [], attachment: [] });
});

test('нотатка до тактів 2–3 зберігається після перезавантаження', async ({ page }) => {
  await openSong(page, SONG.title);
  const add = page.getByRole('button', { name: 'Додати нотатку' });
  await expect(add).toBeDisabled();
  await bar(page, 2).click();
  await bar(page, 3).click({ modifiers: ['Shift'] });
  await page.getByRole('textbox', { name: 'Нотатка' }).fill('Слайд на 7-й — не поспішати');
  await add.click();
  await expect(page.locator('ul.notes li[data-note-id]')).toHaveCount(1);

  await page.reload();
  await openSong(page, SONG.title);
  const note = page.locator('ul.notes li[data-note-id]');
  await expect(note).toHaveCount(1);
  await expect(note).toContainText('Такти 2–3');
  await expect(note).toContainText('Слайд на 7-й — не поспішати');
  await expect(bar(page, 2)).toHaveAttribute('aria-label', 'Такт 2, є нотатка');
  await expect(bar(page, 3)).toHaveAttribute('aria-label', 'Такт 3, є нотатка');
  await expect(bar(page, 4)).toHaveAttribute('aria-label', 'Такт 4');
});

test('нотатку можна змінити (такти й текст) і видалити', async ({ page }) => {
  await openSong(page, SONG.title);
  await bar(page, 1).click();
  await page.getByRole('textbox', { name: 'Нотатка' }).fill('вступ');
  await page.getByRole('button', { name: 'Додати нотатку' }).click();
  // Кнопка нотатки в списку (не такт у табі, хоч підпис той самий).
  await page.locator('ul.notes .note-bars').click();
  await expect(page.getByRole('textbox', { name: 'Нотатка' })).toHaveValue('вступ');
  await bar(page, 4).click({ modifiers: ['Shift'] });
  await page.getByRole('textbox', { name: 'Нотатка' }).fill('увесь вступ');
  await page.getByRole('button', { name: 'Зберегти зміни' }).click();
  const note = page.locator('ul.notes li[data-note-id]');
  await expect(note).toContainText('Такти 1–4');
  await expect(note).toContainText('увесь вступ');

  await page.getByRole('button', { name: 'Видалити нотатку: такти 1–4' }).click();
  await expect(note).toHaveCount(0);
  await page.reload();
  await openSong(page, SONG.title);
  await expect(page.locator('ul.notes li[data-note-id]')).toHaveCount(0);
});

test('вкладення без табу — «Табу немає»; «До бібліотеки» повертає список', async ({ page }) => {
  await openSong(page, ATTACHMENT.title);
  await expect(page.getByText('Табу немає')).toBeVisible();
  await expect(page.locator('tab-view')).toHaveCount(0);
  await page.getByRole('button', { name: '← До бібліотеки' }).click();
  await expect(page.locator('tbody tr[data-song-id]')).toHaveCount(2);
});

test.describe('приватний PDF', () => {
  test.skip(!existsSync(MOVCHATY), 'немає приватних PDF у test/fixtures/private/pdf/');

  test('імпорт «Мовчати.pdf» → відкрити → такти видно', async ({ page }) => {
    await page.getByLabel('Імпортувати таб').setInputFiles(MOVCHATY);
    const count = Number((await page.getByText(/Розпізнано тактів: \d+/).textContent())?.match(/\d+/)?.[0]);
    await page.getByRole('button', { name: 'Зберегти' }).click();
    await openSong(page, 'Мовчати');
    await expect(page.locator('tab-view button[data-bar]')).toHaveCount(count);
  });
});
