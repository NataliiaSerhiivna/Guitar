// «Слухаю» на справжній гітарі (M10, plan.md: «Запис вступу «Мовчати» → очікувана точність»).
// Приватні файли (у git не потрапляють): test/fixtures/private/pdf/Мовчати.pdf і audio/movchaty-intro.wav;
// без них тест пропускається, як у CI. Chrome програє WAV через фейковий мікрофон по колу.
// Ті самі ноти тим самим кодом у Node — `node tools/match-wav.mjs` (docs/research/listening.md): 92,3 % на тактах 1–4.
// Тут поріг нижчий: у браузері запис може почати грати не з початку, а worklet ділить звук на кадри
// не там, де Node, тож відрізки нот трохи інші (research, розділ 5).
import { test, expect } from '@playwright/test';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const wav = resolve('test/fixtures/private/audio/movchaty-intro.wav');
const pdf = resolve('test/fixtures/private/pdf/Мовчати.pdf');
const RECORDING_MS = 38_300;
/** Нижня межа точності в браузері (research/listening.md, розділ 5). */
const MIN_ACCURACY = 70;

test.skip(!existsSync(wav) || !existsSync(pdf), 'немає приватного WAV чи PDF «Мовчати»');
test.use({
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`],
  },
});

test('«Мовчати», такти 1–4, запис через фейковий мікрофон: фрагмент пройдено, точність не нижча за поріг', async ({ page }) => {
  test.setTimeout(RECORDING_MS * 2 + 60_000);
  await page.goto('/');
  await page.getByLabel('Імпортувати таб').setInputFiles(pdf);
  await page.getByRole('button', { name: 'Зберегти' }).click();
  await page.getByRole('button', { name: 'Мовчати' }).click();
  await page.locator('tab-view button[data-bar="1"]').click();
  await page.locator('tab-view button[data-bar="4"]').click({ modifiers: ['Shift'] });
  await page.getByRole('button', { name: 'Слухаю' }).click();
  // Фрагмент закінчується сам, коли курсор пройде такт 4; запис може почати грати з середини — до двох кіл.
  await expect(page.locator('.listen-accuracy')).toBeVisible({ timeout: RECORDING_MS * 2 });
  const accuracy = Number((await page.locator('.listen-accuracy').textContent())?.replace(/\D/g, ''));
  console.log(`«Мовчати» 1–4 у браузері: точність ${accuracy} %, помилок ${await page.locator('.listen-mistakes').textContent()}`);
  expect(accuracy).toBeGreaterThanOrEqual(MIN_ACCURACY);
});
