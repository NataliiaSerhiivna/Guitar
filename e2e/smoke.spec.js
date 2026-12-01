import { test, expect } from '@playwright/test';

test('застосунок відкривається', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle('Гітарний щоденник');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Гітарний щоденник');
});
