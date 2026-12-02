// П2 (ADR-0020): змінні дизайну доходять до компонентів, зокрема крізь Shadow DOM, і стани видно.
// Тіла page.evaluate виконуються в браузері, тому браузерні глобальні імена оголошено явно.
/* global document, getComputedStyle */
import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('song-library table')).toBeVisible();
});

/** @param {import('@playwright/test').Page} page @param {string} name */
const token = (page, name) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);

/** '#rrggbb' → 'rgb(r, g, b)', як його повертає getComputedStyle. @param {string} hex */
const rgb = (hex) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;

test('змінні з tokens.css успадковуються всередині Shadow DOM', async ({ page }) => {
  const text = await token(page, '--color-text');
  expect(text).toMatch(/^#[0-9a-f]{6}$/i);
  const color = await page.evaluate(() => {
    const host = document.createElement('div');
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = '<style>p { color: var(--color-text); }</style><p>тінь</p>';
    document.body.append(host);
    const value = getComputedStyle(/** @type {Element} */ (root.querySelector('p'))).color;
    host.remove();
    return value;
  });
  expect(color).toBe(rgb(text));
});

test('бічна навігація: Бібліотека активна (акцент), Тюнер і Журнал доступні, неактивних заглушок немає', async ({ page }) => {
  const nav = page.getByRole('navigation', { name: 'Розділи' });
  const library = nav.getByRole('button', { name: 'Бібліотека' });
  await expect(library).toHaveAttribute('aria-current', 'page');
  await expect(library).toHaveCSS('background-color', rgb(await token(page, '--color-accent')));
  // Тюнер — перший розділ, що з'явився після бібліотеки (M8), Журнал — M11. Практика — в екрані пісні,
  // заглушку «Практика — скоро» з П2 прибрано: кожна кнопка розділу робоча.
  await expect(nav.getByRole('button')).toHaveText(['Бібліотека', 'Тюнер', 'Журнал']);
  for (const name of ['Тюнер', 'Журнал']) await expect(nav.getByRole('button', { name })).toBeEnabled();
});

test('фокус з клавіатури видно: кільце кольору --color-focus', async ({ page }) => {
  const search = page.getByLabel('Пошук');
  await search.focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(search).toBeFocused();
  const focus = rgb(await token(page, '--color-focus'));
  await expect(search).toHaveCSS('outline-color', focus);
  await expect(search).not.toHaveCSS('outline-style', 'none');
});

test('поле файлу сховане, але доступне з клавіатури: фокус підсвічує кнопку-мітку', async ({ page }) => {
  await page.getByLabel('Пошук').focus();
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByLabel('Імпортувати таб')).toBeFocused();
  const label = page.locator('label.file-button');
  await expect(label).toHaveCSS('outline-color', rgb(await token(page, '--color-focus')));
});

test('активний пункт навігації лишається акцентним під курсором', async ({ page }) => {
  const library = page.getByRole('navigation', { name: 'Розділи' }).getByRole('button', { name: 'Бібліотека' });
  await library.hover();
  await expect(library).toHaveCSS('background-color', rgb(await token(page, '--color-accent')));
});

test('клік мишею по «Імпортувати таб» не лишає кільця фокусу (лише з клавіатури)', async ({ page }) => {
  const chooser = page.waitForEvent('filechooser');
  await page.locator('label.file-button').click();
  await (await chooser).setFiles([]);
  await expect(page.locator('label.file-button')).toHaveCSS('outline-style', 'none');
});

test('порожні live-регіони лишаються в дереві доступності (інакше текст, що з\'явився, не озвучується)', async ({ page }) => {
  for (const role of /** @type {const} */ (['alert', 'status'])) {
    const region = page.locator(`song-library [role=${role}]`);
    await expect(region).toBeEmpty();
    await expect(region).not.toHaveCSS('display', 'none');
  }
});

test('хід імпорту оформлено нейтрально, не як помилку', async ({ page }) => {
  const status = page.getByRole('status');
  await status.evaluate((el) => (el.textContent = 'Розбираю файл…'));
  await expect(status).toHaveCSS('color', rgb(await token(page, '--color-text-muted')));
});

test('повідомлення про помилку оформлене кольором --color-danger', async ({ page }) => {
  await page.getByLabel('Імпортувати таб').setInputFiles({ name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('це не PDF') });
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('PDF не вдалося прочитати');
  await expect(alert).toHaveCSS('color', rgb(await token(page, '--color-danger')));
});
