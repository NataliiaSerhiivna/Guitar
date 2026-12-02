// M6: імпорт → екран перевірки → бібліотека, на справжніх адаптерах (IndexedDB, OPFS, pdfjs з worker).
// Чужі PDF лежать у test/fixtures/private/pdf/ і в git не потрапляють, тож ці тести без них пропускаються.
// Тест битого файлу публічний: він іде і в CI та ловить worker pdfjs без налаштування
// (тоді замість «не вдалося прочитати» була б помилка конфігурації, plan.md «Знахідки» M2).
// Кожен тест Playwright має свій контекст браузера, тобто порожні IndexedDB і OPFS.
// Тіла page.evaluate виконуються в браузері, тому браузерні глобальні імена оголошено явно.
/* global document */
import { test, expect } from '@playwright/test';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const PDF_DIR = fileURLToPath(new URL('../test/fixtures/private/pdf/', import.meta.url));
const MOVCHATY = `${PDF_DIR}Мовчати.pdf`;
const RUSHNYK = `${PDF_DIR}Пісня про рушник (Yuriy Palamarchuk).pdf`;
const NO_PDF = !existsSync(MOVCHATY);
const NO_RUSHNYK = !existsSync(RUSHNYK);

/** @param {import('@playwright/test').Page} page */
const fileInput = (page) => page.getByLabel('Імпортувати таб');
/** @param {import('@playwright/test').Page} page */
const rows = (page) => page.locator('tbody tr[data-song-id]');

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('song-library table')).toBeVisible();
});

test('битий PDF — «не вдалося прочитати», нічого не збережено', async ({ page }) => {
  await fileInput(page).setInputFiles({ name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('це не PDF') });
  await expect(page.getByRole('alert')).toContainText('PDF не вдалося прочитати');
  await expect(rows(page)).toHaveCount(0);
});

test('після помилки той самий файл можна обрати ще раз: поле вибору скинуто', async ({ page }) => {
  const broken = { name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('це не PDF') };
  await fileInput(page).setInputFiles(broken);
  await expect(page.getByRole('alert')).toContainText('PDF не вдалося прочитати');
  await expect(fileInput(page)).toHaveValue('');
});

test('непідтримуваний файл — повідомлення з переліком форматів', async ({ page }) => {
  await fileInput(page).setInputFiles({ name: 'tab.txt', mimeType: 'text/plain', buffer: Buffer.from('e|---0---|') });
  await expect(page.getByRole('alert')).toContainText('не підтримуються');
});

// Правило 11: два імпорти підряд, розбір першого (довший PDF) закінчується пізніше; і розбір, поки відкрили пісню.
// Запізнілий результат не замінює екрана. Сервіси підмінено в браузері, порядок відповідей задає тест.
// Падає, якщо прибрати лічильник `screen` у <song-library>.
test('запізнілий розбір файлу не замінює новішого екрана (лічильник екранів)', async ({ page }) => {
  const result = await page.evaluate(async () => {
    /** @type {((v: unknown) => void)[]} */
    const pending = [];
    const draft = (/** @type {string} */ fileName) => ({
      kind: 'attachment', fileName, message: 'Табу немає.', errors: [], warnings: [], bytes: new Uint8Array(), sourceHash: 'h', sourceFileId: 'h.pdf',
      defaults: { title: fileName, artist: '', status: 'imported' },
    });
    const services = {
      importTab: { extensions: ['pdf'], prepare: () => new Promise((resolve) => pending.push(resolve)) },
      manageSongs: {
        list: async () => [],
        openSong: async () => ({ song: { id: 's', title: 'Пісня', artist: '' }, tab: undefined, notes: [] }),
      },
    };
    const library = /** @type {any} */ (document.createElement('song-library'));
    library.services = services;
    document.body.append(library);
    const file = (/** @type {string} */ name) => new File([new Uint8Array([1])], name);
    const settle = () => new Promise((r) => setTimeout(r, 50));

    // 1) Два файли: другий розібрано першим, перший — пізніше.
    const first = library.startImport(file('перший.pdf'));
    const second = library.startImport(file('другий.pdf'));
    await settle();
    pending[1](draft('другий.pdf'));
    await second;
    pending[0](draft('перший.pdf'));
    await first;
    const afterTwoFiles = library.querySelector('import-review section.card p')?.textContent;

    // 2) Розбір іде, а тим часом відкрили пісню.
    library.showLibrary();
    const third = library.startImport(file('третій.pdf'));
    await settle();
    library.openSong('s');
    await settle();
    pending[2](draft('третій.pdf'));
    await third;
    const afterOpenSong = { songView: Boolean(library.querySelector('song-view')), review: Boolean(library.querySelector('import-review')) };
    library.parentNode.removeChild(library);
    return { afterTwoFiles, afterOpenSong };
  });
  expect(result).toEqual({ afterTwoFiles: 'Файл: другий.pdf', afterOpenSong: { songView: true, review: false } });
});

test.describe('приватні PDF', () => {
  test.skip(NO_PDF, 'немає приватних PDF у test/fixtures/private/pdf/');

  test('імпорт «Мовчати.pdf» → пісня в бібліотеці з рівнем; після перезавантаження лишається', async ({ page }) => {
    await fileInput(page).setInputFiles(MOVCHATY);
    await expect(page.getByRole('heading', { name: 'Перевірка імпорту' })).toBeVisible();
    await expect(page.getByText(/Розпізнано тактів: \d+/)).toBeVisible();
    // П2: відсутні частини екрана (немає дубліката, помилок) не друкуються як текст «null».
    await expect(page.locator('import-review')).not.toContainText('null');
    await expect(page.getByLabel('Назва')).toHaveValue('Мовчати');
    await expect(page.getByLabel('Статус')).toHaveValue('imported');
    await page.getByLabel('Виконавець').fill('Skofka');
    await page.getByRole('button', { name: 'Зберегти' }).click();

    await expect(rows(page)).toHaveCount(1);
    const row = rows(page).first();
    await expect(row).toContainText('Мовчати');
    await expect(row.getByRole('combobox')).toHaveValue('imported');
    await expect(row.locator('td.level')).toHaveText(/^(100|[1-9]\d?)$/);

    await page.reload();
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText('Skofka');
  });

  test('подвійний клік «Зберегти» — одна пісня', async ({ page }) => {
    await fileInput(page).setInputFiles(MOVCHATY);
    await page.getByRole('button', { name: 'Зберегти' }).dblclick();
    await expect(rows(page)).toHaveCount(1);
    await page.reload();
    await expect(rows(page)).toHaveCount(1);
  });

  test('повторний імпорт того самого файлу питає «Замінити таб?» і зберігає виправлення', async ({ page }) => {
    await fileInput(page).setInputFiles(MOVCHATY);
    await page.getByLabel('Назва').fill('Мовчати (виправлено)');
    await page.getByLabel('Долей у такті').fill('6');
    await page.getByLabel('Тривалість долі').selectOption('8');
    await page.getByRole('button', { name: 'Зберегти' }).click();
    await expect(rows(page)).toHaveCount(1);

    await fileInput(page).setInputFiles(MOVCHATY);
    await expect(page.getByText('Цей файл уже імпортовано («Мовчати (виправлено)»). Замінити таб?')).toBeVisible();
    await expect(page.getByLabel('Назва')).toHaveValue('Мовчати (виправлено)');
    await expect(page.getByLabel('Долей у такті')).toHaveValue('6');
    await expect(page.getByLabel('Тривалість долі')).toHaveValue('8');
    await page.getByRole('button', { name: 'Замінити таб' }).click();
    await expect(rows(page)).toHaveCount(1);
  });

  test('PDF без табу — вкладення з рівнем «—», у сортуванні за рівнем — у кінці; пошук і фільтр', async ({ page }) => {
    test.skip(NO_RUSHNYK, 'немає PDF «Пісня про рушник» у test/fixtures/private/pdf/');
    await fileInput(page).setInputFiles(RUSHNYK);
    await expect(page.getByText(/вкладення/)).toBeVisible();
    await page.getByLabel('Назва').fill('Пісня про рушник');
    await page.getByRole('button', { name: 'Зберегти' }).click();
    await fileInput(page).setInputFiles(MOVCHATY);
    await page.getByRole('button', { name: 'Зберегти' }).click();
    await expect(rows(page)).toHaveCount(2);

    await page.getByLabel('Сортування').selectOption('level');
    await expect(rows(page).first()).toContainText('Мовчати');
    await expect(rows(page).last().locator('td.level')).toHaveText('—');

    await page.getByLabel('Пошук').fill('РУШН');
    await expect(rows(page)).toHaveCount(1);
    await page.getByLabel('Пошук').fill('');

    await page.getByLabel('Статус: Мовчати').selectOption('learned');
    await page.getByLabel('Статус', { exact: true }).selectOption('learned');
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText('Мовчати');
    await page.reload();
    await page.getByLabel('Статус', { exact: true }).selectOption('learned');
    await expect(rows(page)).toHaveCount(1);
  });
});
