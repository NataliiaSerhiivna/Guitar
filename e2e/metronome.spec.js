// M9 (ADR-0007, ADR-0027): метроном у справжньому Chrome — те, чого юніт-тест (test/app/metronome.test.js) не бачить.
// Сітку кліків юніт-тест уже перевірив на підробленому годиннику; тут — справжній AudioContext і справжній setInterval:
// 1. запас `time − currentTime` у момент планування кожного кліку (> 0: клік заплановано наперед, а не запізно);
// 2. скільки кліків пропущено (таймер проспав довше за вікно планування);
// 3. справжні затримки пробудження таймера — у звичайній і у фоновій вкладці.
// Поруч у тій самій вкладці працює «наївний» метроном на setInterval(доля): час кожного його виклику — справжній,
// його відхилення від сітки рахує `node tools/metronome-drift.mjs` (docs/research/metronome.md).
//
// Chrome тут запускається не Playwright-ом, а через чистий CDP (e2e/lib/cdp-chrome.js): під Playwright сторінка
// завжди «видима» й таймери не гальмуються, тож фонову вкладку не відтворити (перевірено, ADR-0027).
// Playwright лише піднімає dev-сервер (webServer) і дає baseURL.
//
// Записати дані для research: `$env:RECORD_METRONOME='1'; npx playwright test e2e/metronome.spec.js`
// (файл docs/research/data/metronome-run.json). Хвилина на режим; `METRONOME_SECONDS` — коротше для налагодження,
// `HEADED=1` — з вікном.
// Тіло startInPage виконується в браузері, тому браузерні глобальні імена оголошено явно.
/* global document, window, AudioContext */
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { launchChrome } from './lib/cdp-chrome.js';

const SECONDS = Number(process.env.METRONOME_SECONDS ?? 60);
const OUT = new URL('../docs/research/data/metronome-run.json', import.meta.url);
/** Режими: темп і чи ховати вкладку. 43 BPM — 50 % від 86 («Мовчати»): найдовша тиша між кліками. */
const MODES = [
  { name: 'visible-100', bpm: 100, background: false },
  { name: 'background-100', bpm: 100, background: true },
  { name: 'background-43', bpm: 43, background: true },
];

test.describe.configure({ mode: 'serial' });

/** @type {Record<string, unknown>} */
const runs = {};

/**
 * Виконується у вкладці (через Runtime.evaluate): справжній Metronome на справжніх адаптерах з обгортками, що лише
 * записують, і поруч наївний setInterval. Повертає, коли все запущено; дані — у `window.__metronome`.
 * @param {number} bpm
 */
async function startInPage(bpm) {
  const { createMetronome } = await import('/src/app/metronome.js');
  const { createIntervalWaker, createWebAudioClock } = await import('/src/adapters/audio/web-audio-metronome.js');
  const ctx = new AudioContext();
  const real = createWebAudioClock(ctx);
  const realWaker = createIntervalWaker();
  const rec = { margins: /** @type {number[]} */ ([]), wakes: /** @type {number[]} */ ([]), naive: /** @type {number[]} */ ([]), visibility: /** @type {string[]} */ ([]), clocks: /** @type {number[][]} */ ([]) };
  const clock = { ...real, click: (/** @type {number} */ time, /** @type {boolean} */ accent) => (rec.margins.push(time - ctx.currentTime), real.click(time, accent)) };
  const waker = {
    every: (/** @type {number} */ ms, /** @type {() => void} */ fn) =>
      realWaker.every(ms, () => {
        rec.wakes.push(performance.now());
        fn();
      }),
  };
  const metronome = createMetronome({ clock, waker });
  metronome.configure({ baseBpm: bpm, percent: 100 });
  await metronome.start();
  rec.clocks.push([ctx.currentTime, performance.now()]);
  const naiveId = setInterval(() => rec.naive.push(performance.now()), 60_000 / bpm);
  // Щосекунди: видимість вкладки й обидва годинники (швидкість годинника аудіо — за нахилом).
  const sampleId = setInterval(() => {
    rec.visibility.push(document.visibilityState);
    rec.clocks.push([ctx.currentTime, performance.now()]);
  }, 1000);
  /** @type {any} */ (window).__metronome = {
    async finish() {
      clearInterval(naiveId);
      clearInterval(sampleId);
      rec.clocks.push([ctx.currentTime, performance.now()]);
      await metronome.stop();
      const stats = metronome.stats();
      await ctx.close();
      return { ...rec, stats, userAgent: navigator.userAgent };
    },
  };
}

/** @param {number[]} xs @param {number} q */
const quantile = (xs, q) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(q * xs.length))];

/** Затримка пробудження: інтервал між пробудженнями понад заданих 25 мс. @param {number[]} wakes */
const wakeDelays = (wakes) => wakes.slice(1).map((t, i) => t - wakes[i] - 25);

/** @type {Awaited<ReturnType<typeof launchChrome>> | null} */
let chrome = null;

test.beforeAll(async () => {
  chrome = await launchChrome({ args: ['--autoplay-policy=no-user-gesture-required'] });
});

test.afterAll(async () => {
  await chrome?.close();
  if (!process.env.RECORD_METRONOME || MODES.some((m) => !runs[m.name])) return;
  mkdirSync(new URL('.', OUT), { recursive: true });
  writeFileSync(OUT, `${JSON.stringify({ recordedAt: new Date().toISOString(), seconds: SECONDS, wakeMs: 25, horizonS: 0.1, runs }, null, 1)}\n`);
});

for (const mode of MODES) {
  test(`${mode.background ? 'фонова' : 'звичайна'} вкладка, ${mode.bpm} BPM, ${SECONDS} с: кліки наперед, пропуски й затримки таймера`, async ({ baseURL }) => {
    test.setTimeout((SECONDS + 60) * 1000);
    if (!chrome) throw new Error('Chrome не запущено');
    const tab = await chrome.openTab(`${baseURL}/`);
    // Нова вкладка спершу — about:blank з readyState 'complete'; чекаємо саме сторінку застосунку.
    await expect.poll(() => tab.evaluate(`location.origin + ':' + document.readyState`), { timeout: 15_000 }).toBe(`${new URL(baseURL ?? '').origin}:complete`);
    await tab.evaluate(`(${startInPage.toString()})(${mode.bpm})`);
    let otherId = null;
    if (mode.background) {
      // Інша вкладка того самого вікна стає активною — наша йде у фон.
      const other = await chrome.openTab('about:blank');
      await other.activate();
      otherId = other.targetId;
    }
    await new Promise((r) => setTimeout(r, SECONDS * 1000));
    if (mode.background) await tab.activate();
    const r = await tab.evaluate('window.__metronome.finish()');
    if (otherId) await chrome.send('Target.closeTarget', { targetId: otherId });
    await chrome.send('Target.closeTarget', { targetId: tab.targetId });
    runs[mode.name] = { bpm: mode.bpm, background: mode.background, ...r };

    const hidden = r.visibility.filter((/** @type {string} */ v) => v === 'hidden').length;
    const audioS = r.clocks.at(-1)[0] - r.clocks[0][0];
    const delays = wakeDelays(r.wakes);
    // Запас без першого кліку (у нього — START_LEAD 50 мс від старту).
    const margins = r.margins.slice(1);
    console.log(
      `${mode.name}: hidden ${hidden}/${r.visibility.length} с; пробуджень ${r.wakes.length}, затримка p50 ${quantile(delays, 0.5).toFixed(1)} мс, ` +
        `p99 ${quantile(delays, 0.99).toFixed(1)}, max ${Math.max(...delays).toFixed(1)}; кліків ${r.stats.clicks}, пропущено ${r.stats.skipped}; ` +
        `запас min ${(1000 * Math.min(...r.margins)).toFixed(1)} мс (без першого ${(1000 * Math.min(...margins)).toFixed(1)}); аудіо ${audioS.toFixed(2)} с`,
    );

    // Вкладка справді там, де треба: фонова — прихована майже весь вимір, звичайна — видима.
    if (mode.background) expect(hidden).toBeGreaterThanOrEqual(r.visibility.length - 2);
    else expect(hidden).toBe(0);
    // Кожен заплановений клік — наперед: запас > 0 на справжньому годиннику аудіо в момент виклику click().
    expect(Math.min(...r.margins)).toBeGreaterThan(0);
    // Кожна доля за годинником аудіо або запланована, або пропущена (± перший і заплановані наперед).
    expect(Math.abs(r.stats.clicks + r.stats.skipped - (audioS * mode.bpm) / 60)).toBeLessThanOrEqual(2);
    // У звичайній вкладці таймер не просипає вікна 100 мс — пропусків немає. У фоновій — записуємо як є
    // (залежить від того, чи вважає Chrome вкладку звучною; research/metronome.md).
    if (!mode.background) expect(r.stats.skipped).toBe(0);
  });
}
