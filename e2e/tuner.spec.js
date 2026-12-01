// Тюнер (M8, spec F12, ADR-0021, ADR-0022) у Chrome з фейковим мікрофоном.
// Мікрофон «грає» синтетичний WAV: A2 (5-та струна), розстроєна на −12 центів, пилкою з обертонами.
// WAV генерується тут, до запуску браузера: Chrome читає файл за прапорцем при старті і програє по колу.
// Справжня гітара (приватний WAV відкритих струн) — e2e/tuner-guitar.spec.js.
/* global document, indexedDB, window, MutationObserver */
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeWav } from '../tools/lib/wav.mjs';
import { sawtooth } from '../tools/lib/signals.mjs';

const RATE = 48000;
const DETUNE_CENTS = -12;
const A2 = 110 * 2 ** (DETUNE_CENTS / 1200);
// Абсолютний шлях поза test-results: Playwright очищає test-results перед запуском, а Chrome читає файл за шляхом зі своєї теки.
const dir = join(tmpdir(), 'guitar-diary-e2e');
mkdirSync(dir, { recursive: true });
const wav = join(dir, 'a2-minus-12-cents.wav');
writeFileSync(wav, encodeWav(sawtooth(A2, RATE, 3 * RATE, 0.4), RATE));

test.use({
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`],
  },
});

/** @param {import('@playwright/test').Page} page */
async function openTuner(page) {
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Розділи' }).getByRole('button', { name: 'Тюнер' }).click();
  await expect(page.getByRole('heading', { name: 'Тюнер' })).toBeVisible();
}

test('тюнер: A2 на −12 центів — 5-та струна, «підтягніть», підсвічено струну', async ({ page }) => {
  await openTuner(page);
  await page.getByRole('button', { name: 'Увімкнути мікрофон' }).click();
  await expect(page.locator('.tuner-note')).toHaveText('A2');
  await expect(page.locator('.tuner-string')).toContainText('5-та струна');
  await expect(page.locator('.tuner-cents')).toHaveText(/^−1[0-4] центів — підтягніть$/);
  await expect(page.locator('.tuner-note')).toHaveAttribute('data-state', 'off');
  await expect(page.locator('.tuner-strings li[aria-current="true"]')).toHaveAttribute('data-string', '5');
  await expect(page.getByRole('button', { name: 'Вимкнути мікрофон' })).toBeVisible();
});

test('тюнер: A4 = 437 Гц робить ту саму A2 налаштованою (−12 центів ≈ 437/440)', async ({ page }) => {
  await openTuner(page);
  await page.getByLabel('Ля першої октави (A4), Гц').fill('437');
  await page.getByLabel('Ля першої октави (A4), Гц').press('Enter');
  await page.getByRole('button', { name: 'Увімкнути мікрофон' }).click();
  await expect(page.locator('.tuner-note')).toHaveAttribute('data-state', 'in-tune');
  await expect(page.locator('.tuner-cents')).toContainText('налаштовано');
});

test('тюнер: стрій і A4 зберігаються після перезавантаження (ManageSettings → IndexedDB)', async ({ page }) => {
  await openTuner(page);
  await page.getByLabel('Стрій').selectOption('drop-d');
  await expect(page.locator('.tuner-strings li').first()).toHaveText('6 D2');
  await page.getByLabel('Ля першої октави (A4), Гц').fill('442');
  await page.getByLabel('Ля першої октави (A4), Гц').press('Enter');
  // Дочекатися запису: значення з'являється в IndexedDB асинхронно.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise((resolve) => {
            const open = indexedDB.open('guitar-diary');
            open.onsuccess = () => {
              const get = open.result.transaction('settings').objectStore('settings').get('app');
              get.onsuccess = () => {
                open.result.close();
                resolve(get.result);
              };
            };
          }),
      ),
    )
    .toEqual({ a4: 442, tuningId: 'drop-d' });
  await page.reload();
  await openTuner(page);
  await expect(page.getByLabel('Стрій')).toHaveValue('drop-d');
  await expect(page.getByLabel('Ля першої октави (A4), Гц')).toHaveValue('442');
  await expect(page.locator('.tuner-strings li').first()).toHaveText('6 D2');
});

test('тюнер: зміна строю під час роботи застосовується без перезапуску мікрофона', async ({ page }) => {
  await openTuner(page);
  await page.getByRole('button', { name: 'Увімкнути мікрофон' }).click();
  await expect(page.locator('.tuner-note')).toHaveText('A2');
  await page.getByLabel('Стрій').selectOption('half-step-down');
  // A2 − 12 центів у строї Eb: найближча 5-та струна Ab2, на 88 центів вище.
  await expect(page.locator('.tuner-note')).toHaveText('Ab2');
  await expect(page.locator('.tuner-cents')).toHaveText(/^\+8[6-9] центів — послабте$/);
  await expect(page.getByRole('button', { name: 'Вимкнути мікрофон' })).toBeVisible();
});

test('тюнер: вихід з розділу вимикає мікрофон (доріжки зупинено)', async ({ page }) => {
  await page.addInitScript(() => {
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    /** @type {MediaStream[]} */
    const streams = [];
    Object.assign(window, { micStreams: streams });
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await original(constraints);
      streams.push(stream);
      return stream;
    };
  });
  await openTuner(page);
  await page.getByRole('button', { name: 'Увімкнути мікрофон' }).click();
  await expect(page.locator('.tuner-note')).toHaveText('A2');
  /** Стани доріжок мікрофона: 'live' — мікрофон увімкнено, 'ended' — вимкнено. */
  const states = () =>
    page.evaluate(() =>
      /** @type {MediaStream[]} */ (/** @type {any} */ (window).micStreams).flatMap((s) => s.getTracks().map((t) => t.readyState)),
    );
  expect(await states()).toEqual(['live']);
  await page.getByRole('navigation', { name: 'Розділи' }).getByRole('button', { name: 'Бібліотека' }).click();
  await expect(page.locator('song-library')).toBeVisible();
  await expect.poll(states).toEqual(['ended']);
  expect(await page.evaluate(() => document.querySelector('tuner-view'))).toBeNull();
});

/**
 * Обгортка getUserMedia: рахує виклики, тримає потоки у `window.micStreams`, відповідає із затримкою `delayMs`
 * (як браузер, що питає дозвіл).
 * @param {import('@playwright/test').Page} page
 * @param {number} delayMs
 */
const spyMicrophone = (page, delayMs) =>
  page.addInitScript((delay) => {
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    /** @type {MediaStream[]} */
    const streams = [];
    Object.assign(window, { micStreams: streams, micCalls: 0 });
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      Object.assign(window, { micCalls: /** @type {any} */ (window).micCalls + 1 });
      await new Promise((resolve) => setTimeout(resolve, delay));
      const stream = await original(constraints);
      streams.push(stream);
      return stream;
    };
  }, delayMs);

/** @param {import('@playwright/test').Page} page */
const trackStates = (page) =>
  page.evaluate(() => /** @type {MediaStream[]} */ (/** @type {any} */ (window).micStreams).flatMap((s) => s.getTracks().map((t) => t.readyState)));

test('тюнер: вийти з розділу, поки браузер вмикає мікрофон, — мікрофон усе одно вимикається', async ({ page }) => {
  await spyMicrophone(page, 800);
  await openTuner(page);
  await page.getByRole('button', { name: 'Увімкнути мікрофон' }).click();
  await page.getByRole('navigation', { name: 'Розділи' }).getByRole('button', { name: 'Бібліотека' }).click();
  await expect(page.locator('song-library')).toBeVisible();
  // Потік приходить уже після виходу: його доріжки мають зупинитися.
  await expect.poll(() => trackStates(page), { timeout: 5000 }).toEqual(['ended']);
});

test('тюнер: подвійний клік, поки мікрофон вмикається, — один запит мікрофона і одне прослуховування', async ({ page }) => {
  await spyMicrophone(page, 500);
  await openTuner(page);
  const button = page.getByRole('button', { name: 'Увімкнути мікрофон' });
  await button.click();
  await button.click({ force: true });
  await expect(page.getByRole('button', { name: 'Вимкнути мікрофон' })).toBeVisible();
  expect(await page.evaluate(() => /** @type {any} */ (window).micCalls)).toBe(1);
  await page.getByRole('button', { name: 'Вимкнути мікрофон' }).click();
  await expect.poll(() => trackStates(page)).toEqual(['ended']);
});

test('тюнер: після «Вимкнути» нота не з\'являється знову (запізнілі повідомлення відкидаються)', async ({ page }) => {
  await openTuner(page);
  await page.getByRole('button', { name: 'Увімкнути мікрофон' }).click();
  await expect(page.locator('.tuner-note')).toHaveText('A2');
  await page.getByRole('button', { name: 'Вимкнути мікрофон' }).click();
  // Спостерігаємо 1,5 с: жодного показу ноти після вимкнення.
  const shown = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const note = /** @type {Element} */ (document.querySelector('.tuner-note'));
        /** @type {string[]} */
        const seen = [];
        const observer = new MutationObserver(() => seen.push(note.textContent ?? ''));
        observer.observe(note, { childList: true, characterData: true, subtree: true });
        setTimeout(() => {
          observer.disconnect();
          resolve([note.textContent, ...seen]);
        }, 1500);
      }),
  );
  expect(new Set(/** @type {string[]} */ (shown))).toEqual(new Set(['—']));
});

test('тюнер: повторний клік на «Тюнер» у навігації не вимикає мікрофон', async ({ page }) => {
  await openTuner(page);
  await page.getByRole('button', { name: 'Увімкнути мікрофон' }).click();
  await expect(page.locator('.tuner-note')).toHaveText('A2');
  await page.getByRole('navigation', { name: 'Розділи' }).getByRole('button', { name: 'Тюнер' }).click();
  await expect(page.getByRole('button', { name: 'Вимкнути мікрофон' })).toBeVisible();
  await expect(page.locator('.tuner-note')).toHaveText('A2');
});

test('тюнер: A4 поза 415–466 чи порожнє — помилка під полем, нічого не збережено', async ({ page }) => {
  await openTuner(page);
  const a4 = page.getByLabel('Ля першої октави (A4), Гц');
  for (const bad of ['500', '400', '']) {
    await a4.fill(bad);
    await a4.press('Enter');
    await expect(page.getByRole('alert')).toContainText('A4 — число від 415 до 466 Гц');
    await expect(a4).toHaveAttribute('aria-invalid', 'true');
  }
  await a4.fill('441');
  await a4.press('Enter');
  await expect(page.getByRole('alert')).toHaveText('');
  await expect(a4).not.toHaveAttribute('aria-invalid');
  await page.reload();
  await openTuner(page);
  await expect(page.getByLabel('Ля першої октави (A4), Гц')).toHaveValue('441');
});

test('тюнер: зона «налаштовано» на шкалі — та сама межа, що в домені (±5 центів)', async ({ page }) => {
  await openTuner(page);
  const meter = page.locator('.tuner-meter');
  await expect(meter).toHaveAttribute('low', '-5');
  await expect(meter).toHaveAttribute('high', '5');
});

test('тюнер: відмова в доступі до мікрофона — зрозуміле повідомлення', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));
  });
  await openTuner(page);
  await page.getByRole('button', { name: 'Увімкнути мікрофон' }).click();
  await expect(page.getByRole('alert')).toContainText('Немає доступу до мікрофона');
  await expect(page.getByRole('button', { name: 'Увімкнути мікрофон' })).toBeVisible();
});
