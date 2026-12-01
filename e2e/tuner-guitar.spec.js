// Тюнер на справжній гітарі (M8, plan.md: «WAV відкритих струн через фейковий мікрофон Playwright»).
// WAV приватний (test/fixtures/private/audio/open-strings.wav, у git не потрапляє): без нього тест пропускається, як у CI.
// У записі по черзі звучать відкриті струни від 1-ї до 6-ї (27 с); Chrome програє його по колу.
// Ті самі ноти тим самим YIN у Node — `node tools/pitch-wav.mjs` (docs/research/pitch.md).
/* global document, MutationObserver */
import { test, expect } from '@playwright/test';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const wav = resolve('test/fixtures/private/audio/open-strings.wav');
const RECORDING_MS = 27_000;

test.skip(!existsSync(wav), 'немає приватного WAV відкритих струн');
test.use({
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`],
  },
});

test('тюнер на записі відкритих струн: за один прохід показано всі 6 струн стандартного строю', async ({ page }) => {
  test.setTimeout(RECORDING_MS * 2 + 30_000);
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Розділи' }).getByRole('button', { name: 'Тюнер' }).click();
  await page.getByRole('button', { name: 'Увімкнути мікрофон' }).click();
  // Збираємо все, що показує тюнер, протягом проходу запису (+ запас: невідомо, з якого місця почнеться коло).
  const seen = await page.evaluate(
    (ms) =>
      new Promise((done) => {
        /** @type {Set<string>} */
        const shown = new Set();
        const note = /** @type {Element} */ (document.querySelector('.tuner-note'));
        const string = /** @type {Element} */ (document.querySelector('.tuner-string'));
        const observer = new MutationObserver(() => {
          if (note.getAttribute('data-state') !== 'idle') shown.add(`${string.textContent?.split(' ')[0]} ${note.textContent}`);
        });
        observer.observe(note, { childList: true, characterData: true, subtree: true, attributes: true });
        setTimeout(() => {
          observer.disconnect();
          done([...shown]);
        }, ms);
      }),
    RECORDING_MS + 5_000,
  );
  for (const expected of ['1-та E4', '2-та B3', '3-та G3', '4-та D3', '5-та A2', '6-та E2']) {
    expect(seen, `показано: ${JSON.stringify(seen)}`).toContain(expected);
  }
});
