// M10: режим «слухаю» на екрані пісні — курсор «чекає ноту» (spec F6, з M9), кольори нот (F10), підсумок (F11).
// Справжні сервіси Listen і Practice (M11: спроба → журнал; журнал тут — масив `__journal`) з імітованим мікрофоном: тест сам «грає» ноти кадрами,
// тож перевіряється весь ланцюг UI → app → domain без аудіо. Таб — публічна фікстура (такти 1–4 The Last of Us),
// тож тест іде і в CI. Справжній запис через фейковий мікрофон Chrome — e2e/listen-guitar.spec.js.
// Тіла page.evaluate виконуються в браузері, тому браузерні глобальні імена оголошено явно.
/* global document, window */
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const TAB = JSON.parse(readFileSync(new URL('../test/fixtures/tabs/the-last-of-us-bars-1-4.json', import.meta.url), 'utf8'));

/**
 * Створює <song-view> з табом і справжнім Listen на імітованому мікрофоні. У вікні — `__mic`:
 * `play(назва)` шле кадри ноти, `release()` завершує старт мікрофона (якщо `holdStart`), `active` — відкриті підписки.
 * @param {import('@playwright/test').Page} page
 * @param {{ holdStart?: boolean }} [options]
 */
async function mount(page, { holdStart = false } = {}) {
  await page.evaluate(
    async ({ tab, holdStart }) => {
      const { createListen } = await import('/src/app/listen.js');
      const { createPractice } = await import('/src/app/practice.js');
      const { createMetronome } = await import('/src/app/metronome.js');
      const { createIntervalWaker, createWebAudioClock } = await import('/src/adapters/audio/web-audio-metronome.js');
      const { LISTEN_TOLERANCES } = await import('/src/domain/listening.js');
      const { midiToHz, noteNameToMidi } = await import('/src/domain/pitch.js');
      /** @type {Set<(e: { hz: number, confidence: number, t: number }) => void>} */
      const active = new Set();
      /** @type {(() => void)[]} */
      const waiting = [];
      let t = 0;
      const pitchStream = {
        /** @param {(e: { hz: number, confidence: number, t: number }) => void} onPitch */
        async start(onPitch) {
          if (holdStart) await new Promise((resolve) => waiting.push(() => resolve(undefined)));
          active.add(onPitch);
          return { stop: async () => void active.delete(onPitch) };
        },
      };
      /** @type {any} */ (window).__mic = {
        active,
        release: () => waiting.splice(0).forEach((f) => f()),
        /** @param {string} name */
        play(name) {
          for (let i = 0; i < LISTEN_TOLERANCES.minFrames; i += 1) {
            for (const listener of active) listener({ hz: midiToHz(noteNameToMidi(name)), confidence: 0.99, t: (t += 21) });
          }
          t += 300;
        },
      };
      const services = {
        manageSongs: {
          openSong: async () => ({ song: { id: 's', title: 'The Last of Us', artist: '' }, tab, notes: [] }),
          listNotes: async () => [],
        },
        listen: createListen({ pitchStream, settings: { get: async () => undefined } }),
        // Справжній метроном (M9): AudioContext і setInterval браузера.
        metronome: createMetronome({ clock: createWebAudioClock(), waker: createIntervalWaker() }),
      };
      /** @type {unknown[]} */
      const journal = [];
      /** @type {any} */ (window).__journal = journal;
      /** @type {any} */ (services).practice = createPractice({
        listen: services.listen,
        sessions: { append: async (/** @type {unknown} */ e) => void journal.push(e) },
        clock: { now: () => Date.now() },
        ids: { newId: () => crypto.randomUUID() },
        metronome: services.metronome,
      });
      const view = /** @type {any} */ (document.createElement('song-view'));
      view.services = services;
      view.songId = 's';
      document.getElementById('app')?.replaceChildren(view);
    },
    { tab: TAB, holdStart },
  );
  await expect(page.locator('tab-view button[data-bar]')).toHaveCount(4);
}

/** Група події в Shadow DOM <tab-view>. @param {import('@playwright/test').Page} page @param {number} bar @param {number} event */
const ev = (page, bar, event) => page.locator(`tab-view button[data-bar="${bar}"] g[data-event="${event}"]`);
/** @param {import('@playwright/test').Page} page @param {string} name */
const play = (page, name) => page.evaluate((n) => /** @type {any} */ (window).__mic.play(n), name);
const activeMics = (/** @type {import('@playwright/test').Page} */ page) => page.evaluate(() => /** @type {any} */ (window).__mic.active.size);

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('song-library')).toBeVisible();
});

test('курсор чекає ноту: влучання — зелене, курсор далі; зайва нота — курсор стоїть; пропуск — червоне', async ({ page }) => {
  await mount(page);
  // Такт 2 — фрагмент: виділення задає, що слухати.
  await page.locator('tab-view button[data-bar="2"]').click();
  await expect(page.locator('.listen-status')).toContainText('Слухатиму такт 2');
  await page.getByRole('button', { name: 'Слухаю' }).click();
  await expect(page.getByRole('button', { name: 'Стоп' })).toBeVisible();
  // Курсор — на першій події такту 2 (B4: 1-ша струна, лад 7).
  await expect(ev(page, 2, 0)).toHaveAttribute('data-cursor', '');
  await expect(page.locator('.listen-status')).toContainText('Чекаю ноту: такт 2, подія 1');

  await play(page, 'B4');
  await expect(ev(page, 2, 0)).toHaveAttribute('data-status', 'hit');
  await expect(ev(page, 2, 0)).not.toHaveAttribute('data-cursor');
  await expect(ev(page, 2, 1)).toHaveAttribute('data-cursor', '');

  // C#2 немає ні в такті, ні в відзвуку: зайва нота, курсор стоїть.
  await play(page, 'C#2');
  await expect(ev(page, 2, 1)).toHaveAttribute('data-cursor', '');

  // Подію 2.1 (B3) пропущено: зіграно G3 з події 2.2.
  await play(page, 'G3');
  await expect(ev(page, 2, 1)).toHaveAttribute('data-status', 'skip');
  await expect(ev(page, 2, 2)).toHaveAttribute('data-status', 'hit');
  await expect(ev(page, 2, 3)).toHaveAttribute('data-cursor', '');

  // Колір влучання — з tokens.css (--color-success), пропуску — --color-danger.
  const [hit, skip, success, danger] = await page.evaluate(() => {
    const root = /** @type {ShadowRoot} */ (document.querySelector('tab-view')?.shadowRoot);
    const fill = (/** @type {string} */ sel) => window.getComputedStyle(/** @type {Element} */ (root.querySelector(sel))).fill;
    const token = (/** @type {string} */ name) => window.getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return [fill('button[data-bar="2"] g[data-event="0"] .fret'), fill('button[data-bar="2"] g[data-event="1"] .fret'), token('--color-success'), token('--color-danger')];
  });
  const rgb = (/** @type {string} */ hex) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
  expect(hit).toBe(rgb(success));
  expect(skip).toBe(rgb(danger));

  await page.getByRole('button', { name: 'Стоп' }).click();
  await expect(page.locator('.listen-summary')).toBeVisible();
  await expect(page.locator('.listen-mistakes')).toHaveText('2 (пропущено 1, зайвих 1)');
  await expect(page.locator('.listen-problem-bars')).toHaveText('2 (2)');
  expect(await activeMics(page)).toBe(0);
  // M11: спробу записано в журнал (Practice), з тими самими цифрами, що в підсумку.
  await expect(page.locator('.listen-journal')).toHaveText('Спробу записано в журнал.');
  const [event] = await page.evaluate(() => /** @type {any} */ (window).__journal);
  expect(event).toMatchObject({ songId: 's', fromBar: 2, toBar: 2, mistakes: 2, problemBars: [2], bpmPercent: null }); // метроном не вмикали (ADR-0027)
});

test('фрагмент пройдено — мікрофон вимикається сам, підсумок 100 %', async ({ page }) => {
  await mount(page);
  await page.locator('tab-view button[data-bar="4"]').click();
  await page.getByRole('button', { name: 'Слухаю' }).click();
  await expect(page.getByRole('button', { name: 'Стоп' })).toBeVisible();
  const notes = await page.evaluate(async (tab) => {
    const { expectedSequence } = await import('/src/domain/listening.js');
    const { midiToNoteName } = await import('/src/domain/pitch.js');
    return expectedSequence(tab, { fromBar: 4, toBar: 4 }).map((e) => midiToNoteName(e.required[0]));
  }, TAB);
  for (const n of notes) await play(page, n);
  await expect(page.locator('.listen-accuracy')).toHaveText('100 %');
  await expect(page.getByRole('button', { name: 'Слухаю' })).toBeVisible();
  await expect(page.locator('.listen-status')).toHaveText('Фрагмент пройдено.');
  expect(await activeMics(page)).toBe(0);
});

test('акорд: статус каже, що перевірка приблизна (ADR-0011), подія позначена як поліфонічна', async ({ page }) => {
  await mount(page);
  await page.locator('tab-view button[data-bar="1"]').click();
  await page.getByRole('button', { name: 'Слухаю' }).click();
  await expect(ev(page, 1, 0)).toHaveAttribute('data-polyphonic', '');
  await expect(page.locator('.listen-status')).toContainText('Акорд: перевірка приблизна');
  // Зіграно лише бас (E2) — подію зараховано.
  await play(page, 'E2');
  await expect(ev(page, 1, 0)).toHaveAttribute('data-status', 'hit');
});

// Правило 11 CLAUDE.md: пішли з пісні, поки мікрофон вмикався (браузер питав дозвіл), — коли старт завершиться,
// мікрофон має одразу вимкнутися. Падає, якщо прибрати перевірку покоління в toggleListening.
test('вихід з пісні під час старту мікрофона — мікрофон не лишається увімкненим', async ({ page }) => {
  await mount(page, { holdStart: true });
  await page.getByRole('button', { name: 'Слухаю' }).click();
  await expect(page.getByRole('button', { name: 'Слухаю' })).toBeDisabled();
  // Не view.remove(): у SongView є власний метод remove(id) — видалення нотатки, він перекриває Element.remove.
  await page.evaluate(() => document.getElementById('app')?.replaceChildren());
  await page.evaluate(() => /** @type {any} */ (window).__mic.release());
  await expect.poll(() => activeMics(page)).toBe(0);
  // І подій від нього вже ніхто не обробляє: курсор не рухається, бо елемента немає, а сервіс не падає.
  await play(page, 'G4');
});

test('відмова в мікрофоні — повідомлення, курсор прибрано, можна спробувати ще раз', async ({ page }) => {
  await mount(page);
  await page.evaluate(() => {
    const view = /** @type {any} */ (document.querySelector('song-view'));
    const real = view.services.practice;
    let denied = false;
    view.services = {
      ...view.services,
      practice: { listen: (/** @type {any[]} */ ...args) => (denied ? real.listen(...args) : ((denied = true), Promise.reject(new DOMException('ні', 'NotAllowedError')))) },
    };
  });
  await page.getByRole('button', { name: 'Слухаю' }).click();
  await expect(page.locator('.listen-error')).toContainText('Немає доступу до мікрофона');
  await expect(page.locator('tab-view g[data-cursor]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Слухаю' }).click();
  await expect(page.getByRole('button', { name: 'Стоп' })).toBeVisible();
});

// M9 (ADR-0027): зациклення з метрономом на 70 % — кожен прохід окремою подією з темпом; підсумок проходу
// видно, поки йде наступний; вихід з пісні вимикає і мікрофон, і метроном.
test('зациклення з метрономом: прохід за проходом, темп у журналі, підсумок проходу; вихід — усе вимкнено', async ({ page }) => {
  await mount(page);
  await page.getByRole('combobox', { name: 'Темп' }).selectOption('70');
  await page.getByRole('button', { name: 'Метроном' }).click();
  await expect(page.getByRole('button', { name: 'Вимкнути метроном' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.metronome-bpm')).toContainText(`(70 % від ${TAB.tempo})`);
  // Темп у табі є — базовий не змінюється: у журналі відсоток саме від темпу табу (`/code-review` M9).
  await expect(page.getByRole('spinbutton', { name: 'Базовий темп (з табу)' })).toBeDisabled();
  await page.locator('tab-view button[data-bar="4"]').click();
  await page.getByLabel('Повторювати фрагмент').check();
  await page.getByRole('button', { name: 'Слухаю' }).click();
  await expect(page.locator('.listen-status')).toContainText('Прохід 1.');
  // Повтор обирається до старту.
  await expect(page.getByLabel('Повторювати фрагмент')).toBeDisabled();
  const notes = await page.evaluate(async (tab) => {
    const { expectedSequence } = await import('/src/domain/listening.js');
    const { midiToNoteName } = await import('/src/domain/pitch.js');
    return expectedSequence(tab, { fromBar: 4, toBar: 4 }).map((e) => midiToNoteName(e.required[0]));
  }, TAB);
  for (const n of notes) await play(page, n);
  // Прохід 1 записано, слухання триває: курсор знову на першій події, кнопка — «Стоп».
  await expect(page.locator('.listen-summary h3')).toHaveText('Підсумок проходу 1');
  await expect(page.locator('.listen-accuracy')).toHaveText('100 %');
  await expect(page.locator('.listen-journal')).toHaveText('Спробу записано в журнал.');
  await expect(page.locator('.listen-status')).toContainText('Прохід 2.');
  await expect(page.getByRole('button', { name: 'Стоп' })).toBeVisible();
  await expect(ev(page, 4, 0)).toHaveAttribute('data-cursor', '');
  await play(page, notes[0]);
  await page.getByRole('button', { name: 'Стоп' }).click();
  await expect(page.locator('.listen-summary h3')).toHaveText('Підсумок спроби');
  const journal = await page.evaluate(() => /** @type {any} */ (window).__journal);
  expect(journal.map((/** @type {any} */ e) => [e.fromBar, e.toBar, e.accuracy, e.bpmPercent])).toEqual([
    [4, 4, 1, 70],
    [4, 4, 1 / notes.length, 70],
  ]);
  // Вихід з пісні: метроном вимкнено.
  const running = await page.evaluate(async () => {
    const view = /** @type {any} */ (document.querySelector('song-view'));
    const { metronome } = view.services;
    document.getElementById('app')?.replaceChildren();
    await new Promise((r) => setTimeout(r, 50));
    return metronome.status().running;
  });
  expect(running).toBe(false);
});

// `/code-review` M9: «Стоп» до першої ноти нового проходу не затирає підсумок завершеного порожнім «0 %».
test('зациклення: «Стоп» одразу після проходу — лишається підсумок проходу, у журналі одна подія', async ({ page }) => {
  await mount(page);
  await page.locator('tab-view button[data-bar="4"]').click();
  await page.getByLabel('Повторювати фрагмент').check();
  await page.getByRole('button', { name: 'Слухаю' }).click();
  await expect(page.getByRole('button', { name: 'Стоп' })).toBeVisible();
  const notes = await page.evaluate(async (tab) => {
    const { expectedSequence } = await import('/src/domain/listening.js');
    const { midiToNoteName } = await import('/src/domain/pitch.js');
    return expectedSequence(tab, { fromBar: 4, toBar: 4 }).map((e) => midiToNoteName(e.required[0]));
  }, TAB);
  for (const n of notes) await play(page, n);
  await expect(page.locator('.listen-summary h3')).toHaveText('Підсумок проходу 1');
  await page.getByRole('button', { name: 'Стоп' }).click();
  await expect(page.locator('.listen-status')).toHaveText('Прослуховування зупинено.');
  await expect(page.locator('.listen-summary h3')).toHaveText('Підсумок проходу 1');
  await expect(page.locator('.listen-accuracy')).toHaveText('100 %');
  await expect(page.getByLabel('Повторювати фрагмент')).toBeEnabled();
  expect(await page.evaluate(() => /** @type {any} */ (window).__journal.length)).toBe(1);
});
