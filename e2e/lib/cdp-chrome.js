// Chrome без Playwright, через Chrome DevTools Protocol (WebSocket з Node 22). Лише для e2e/metronome.spec.js.
// Навіщо: Playwright тримає свої сторінки «видимими» (емуляція фокусу й видимості) і вимикає гальмування фонових
// вкладок, тож справжньої фонової вкладки під ним не буває — перевірено: навіть коли активна інша вкладка того самого
// вікна, `document.visibilityState` лишається 'visible'. Під чистим CDP та сама дія дає 'hidden' і таймер раз на ~1 с.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Де шукати Chrome (той самий, що `channel: 'chrome'` у playwright.config.js); `CHROME_PATH` — перевизначити. */
const CHROME_PATHS = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/opt/google/chrome/chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];

/** @param {number} ms */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Запускає Chrome з окремим профілем і повертає клієнт CDP.
 * @param {{ args?: string[], headless?: boolean }} [options]
 */
export async function launchChrome({ args = [], headless = !process.env.HEADED } = {}) {
  const exe = CHROME_PATHS.find((p) => p && existsSync(p));
  if (!exe) throw new Error('Chrome не знайдено: задайте CHROME_PATH');
  const profile = mkdtempSync(join(tmpdir(), 'cdp-chrome-'));
  const flags = [
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    ...(headless ? ['--headless=new'] : []),
    ...(process.platform === 'linux' && process.env.CI ? ['--no-sandbox'] : []),
    ...args,
    'about:blank',
  ];
  const proc = spawn(exe, flags, { stdio: 'ignore' });
  // Порт, який обрав Chrome, — у файлі DevToolsActivePort профілю. Файл з'являється раніше, ніж Chrome його
  // дописав, тож чекаємо обидва рядки (`/code-review` M9).
  const portFile = join(profile, 'DevToolsActivePort');
  let port = '';
  let path = '';
  for (let i = 0; i < 100 && !(port && path); i += 1) {
    if (existsSync(portFile)) [port = '', path = ''] = readFileSync(portFile, 'utf8').trim().split('\n');
    if (!(port && path)) await sleep(100);
  }
  if (!(port && path)) throw new Error('Chrome не відкрив порт налагодження');
  const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve);
    ws.addEventListener('error', reject);
  });
  let id = 0;
  /** @type {Map<number, { resolve: (v: any) => void, reject: (e: Error) => void }>} */
  const pending = new Map();
  ws.addEventListener('message', (m) => {
    const d = JSON.parse(String(m.data));
    const p = d.id && pending.get(d.id);
    if (!p) return;
    pending.delete(d.id);
    if (d.error) p.reject(new Error(`${d.error.message} ${d.error.data ?? ''}`));
    else p.resolve(d.result);
  });
  /**
   * @param {string} method
   * @param {Record<string, unknown>} [params]
   * @param {string} [sessionId]
   * @returns {Promise<any>}
   */
  const send = (method, params = {}, sessionId = undefined) =>
    new Promise((resolve, reject) => {
      const i = ++id;
      pending.set(i, { resolve, reject });
      ws.send(JSON.stringify({ id: i, method, params, sessionId }));
    });

  return {
    send,
    /**
     * Нова вкладка в тому самому вікні; `evaluate` виконує вираз у ній і повертає значення (проміси дочікуються).
     * @param {string} url
     */
    async openTab(url) {
      const { targetId } = await send('Target.createTarget', { url, newWindow: false });
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      await send('Runtime.enable', {}, sessionId);
      return {
        targetId,
        activate: () => send('Target.activateTarget', { targetId }),
        /** @param {string} expression */
        async evaluate(expression) {
          const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
          if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
          return r.result.value;
        },
      };
    },
    async close() {
      await send('Browser.close').catch(() => {});
      ws.close();
      proc.kill();
      await sleep(300);
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
}
