// Таблиця docs/research/metronome.md: відхилення кліків від сітки — наївний setInterval проти планувальника за
// годинником AudioContext (ADR-0007), на справжніх вимірах Chrome, а не на заданому джитері.
// Дані записує e2e: `$env:RECORD_METRONOME='1'; npx playwright test e2e/metronome.spec.js`
// → docs/research/data/metronome-run.json (звичайна і фонова вкладка, хвилина на режим).
// Запуск: `node tools/metronome-drift.mjs [шлях до json]`.
//
// Що рахується:
// - наївний метроном: setInterval(доля) у тій самій вкладці; клік звучав би в момент виклику. Відхилення n-го виклику
//   від сітки t0 + n·T (t0 — перший виклик), за системним годинником (performance.now): джитер (|відхилення|) і
//   дрейф (відхилення в кінці хвилини, зі знаком);
// - планувальник: клік стоїть на сітці годинника аудіо за побудовою (Node-тест перевіряє формулу), тож тут важить,
//   чи кожен клік заплановано наперед (запас `time − currentTime`) і скільки пропущено; плюс справжні затримки
//   пробуджень таймера 25 мс і швидкість годинника аудіо відносно системного.
import { readFileSync } from 'node:fs';

const file = process.argv[2] ?? new URL('../docs/research/data/metronome-run.json', import.meta.url);
const data = JSON.parse(readFileSync(file, 'utf8'));

/** @param {number[]} xs @param {number} q */
const quantile = (xs, q) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(q * xs.length))];
/** @param {number} x */
const ms = (x) => x.toFixed(1).replace('.', ',');

/**
 * Відхилення викликів від сітки t0 + n·T, мс.
 * @param {number[]} times performance.now() викликів
 * @param {number} beatMs
 */
function gridDeviation(times, beatMs) {
  return times.map((t, n) => t - (times[0] + n * beatMs));
}

const rows = Object.entries(data.runs).map(([name, r]) => {
  const beatMs = 60_000 / r.bpm;
  const dev = gridDeviation(r.naive, beatMs);
  const abs = dev.map(Math.abs);
  const wakes = r.wakes.slice(1).map((t, i) => t - r.wakes[i] - data.wakeMs);
  const margins = r.margins.slice(1).map((m) => 1000 * m); // без першого кліку (START_LEAD)
  // Щосекундні відліки без першого (старт пристрою) і останнього (знято під час зупинки); замало — «—».
  const [a0, p0] = r.clocks[1] ?? [0, 0];
  const [a1, p1] = r.clocks.at(-2) ?? [0, 0];
  const rate = r.clocks.length >= 4 && p1 > p0 ? (a1 - a0) / ((p1 - p0) / 1000) : null;
  // Старт: скільки системного часу годинник аудіо ще стояв (перший відлік — одразу після start(), другий — через 1 с).
  const [s0, sp0] = r.clocks[0];
  const [s1, sp1] = r.clocks[1] ?? r.clocks[0];
  const frozenMs = sp1 - sp0 - 1000 * (s1 - s0);
  const hidden = r.visibility.filter((v) => v === 'hidden').length;
  return {
    name,
    bpm: r.bpm,
    tab: r.background ? `фонова (hidden ${hidden}/${r.visibility.length} с)` : 'звичайна',
    naive: `${ms(quantile(abs, 0.5))} / ${ms(quantile(abs, 0.95))} / ${ms(Math.max(...abs))}`,
    drift: `${dev.at(-1) >= 0 ? '+' : ''}${ms(dev.at(-1))}`,
    clicks: `${r.stats.clicks}, пропущено ${r.stats.skipped}`,
    margin: `${ms(Math.min(...margins))} / ${ms(quantile(margins, 0.01))}`,
    wake: `${ms(quantile(wakes, 0.5))} / ${ms(quantile(wakes, 0.99))} / ${ms(Math.max(...wakes))}`,
    rate: rate === null ? '—' : rate.toFixed(4).replace('.', ','),
    frozen: ms(Math.max(0, frozenMs)),
  };
});

console.log(`Записано: ${data.recordedAt}, ${data.seconds} с на режим; пробудження кожні ${data.wakeMs} мс, вікно ${1000 * data.horizonS} мс.`);
console.log(`Браузер: ${Object.values(data.runs)[0].userAgent}`);
console.log('');
console.log('| Режим | BPM | Вкладка | Наївний setInterval: |відхилення| p50 / p95 / max, мс | Наївний: дрейф за хвилину, мс | Планувальник: кліків | Запас min / p1, мс | Затримка пробудження p50 / p99 / max, мс | Годинник аудіо ÷ системний | Годинник аудіо стояв після старту, мс |');
console.log('|---|---|---|---|---|---|---|---|---|---|');
for (const r of rows) console.log(`| ${r.name} | ${r.bpm} | ${r.tab} | ${r.naive} | ${r.drift} | ${r.clicks} | ${r.margin} | ${r.wake} | ${r.rate} | ${r.frozen} |`);
