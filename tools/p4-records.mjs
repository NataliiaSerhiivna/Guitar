// П4: «слухаю» і тюнер на трьох записах користувачки — одна таблиця для «до» і «після» (research/guitarset.md, розділи 4 і 6).
// Запуск: node tools/p4-records.mjs [--rise-db 3,6,10]
// «До» — той самий скрипт з доменом коміту abf0b3e: node tools/run-at-commit.mjs abf0b3e tools/p4-records.mjs
// Без прапорця — допуски застосунку (`LISTEN_TOLERANCES`, «слухаю» без правила продовження, колонка «—»); з ним —
// «слухаю» з правилом (`continueDecay`) і цим порогом, по рядку на значення: відкинутий варіант (ADR-0030). Тюнер — як застосунок: після П4 `tunerStep`
// (ADR-0031), до П4 — `tunerReading` на кожен кадр. Відкинутий тюнер з медіаною — tools/proto/tuner-median/eval.mjs.
// Записи приватні (test/fixtures/private/audio/, у git не потрапляють); очікувані ноти — таби:
// movchaty-intro — ручна фікстура тактів 1–4 (як у research/listening.md), open-strings і string1-frets —
// test/fixtures/listen/*.json (по одній ноті на такт, у порядку гри).
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { decodeWav } from './lib/wav.mjs';
import { trackPitch } from './lib/pitch-track.mjs';
import { mutationSensitivity, onsetsFromFrames, runAttempt } from './lib/listen-eval.mjs';
import { hasTunerStep, tunerReadings } from './lib/tuner-eval.mjs';
import { expectedSequence, LISTEN_TOLERANCES } from '../src/domain/listening.js';
import * as tuner from '../src/domain/tuner.js';

const A4 = 440;
const AUDIO = 'test/fixtures/private/audio';
const RECORDS = Object.freeze([
  { wav: 'movchaty-intro.wav', tab: 'test/fixtures/private/movchaty-bars-1-4.json', bars: { fromBar: 1, toBar: 4 } },
  { wav: 'open-strings.wav', tab: 'test/fixtures/listen/open-strings.json', bars: {} },
  { wav: 'string1-frets.wav', tab: 'test/fixtures/listen/string1-frets.json', bars: {} },
]);

const { values } = parseArgs({ options: { 'rise-db': { type: 'string' } } });
/** @type {(number | undefined)[]} */
const riseGrid = values['rise-db'] ? values['rise-db'].split(',').map(Number) : [undefined];
if (riseGrid.some((x) => x !== undefined && !Number.isFinite(x))) {
  console.error(`--rise-db: числа через кому, а не ${values['rise-db']}`);
  process.exit(2);
}
const shown = (/** @type {number | undefined} */ x) => (x === undefined ? '—' : String(x));

const pct = (/** @type {number} */ a, /** @type {number} */ b) => (b ? `${((100 * a) / b).toFixed(1)} %` : '—');
const load = async (/** @type {string} */ wav) => {
  const { sampleRate, samples } = decodeWav(new Uint8Array(await readFile(`${AUDIO}/${wav}`)));
  return trackPitch(samples, sampleRate);
};

console.log(`LISTEN_TOLERANCES ${JSON.stringify(LISTEN_TOLERANCES)}; A4 = ${A4}`);
console.log('');
console.log('| Запис | riseDb | Подій | Початків нот | Точність | Пропуски | Зайві | На октаву | Знайдено «не зіграно» | Знайдено «не той лад» | Хибні тривоги |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|');
/** Відбиток кожної події (початки нот і стани подій) на запис і поріг: однаковий — збіг до події. @type {string[]} */
const traces = [];
for (const r of RECORDS) {
  const expected = expectedSequence(JSON.parse(await readFile(r.tab, 'utf8')), r.bars);
  const frames = await load(r.wav);
  for (const riseDb of riseGrid) {
    const tol = { a4: A4, ...LISTEN_TOLERANCES, ...(riseDb === undefined ? {} : { continueDecay: true, riseDb }) };
    const onsets = onsetsFromFrames(frames, tol);
    const { summary: s, attempt } = runAttempt(expected, onsets, tol);
    traces.push(`${r.wav}, riseDb ${shown(riseDb)}: ${createHash('sha256').update(JSON.stringify([onsets, attempt.statuses])).digest('hex').slice(0, 16)}`);
    const m = mutationSensitivity(expected, onsets, tol);
    console.log(`| ${r.wav} | ${shown(riseDb)} | ${s.required} | ${onsets.length} | ${pct(s.hits, s.required)} | ${s.skipped} | ${s.extras} | ${s.octaveHits} | ${m.missing.found}/${m.targets} | ${m.wrong.found}/${m.targets} | ${m.missing.collateral + m.wrong.collateral} |`);
  }
}

console.log('');
for (const t of traces) console.log(`Відбиток початків і станів подій (sha256), ${t}`);

// Тюнер на відкритих струнах: у вікні кожної струни — частка показів з іншою струною і розкид центів.
const { windows } = JSON.parse(await readFile('docs/research/data/open-strings-windows.json', 'utf8'));
const frames = await load('open-strings.wav');
const q = (/** @type {number[]} */ xs, /** @type {number} */ p) => xs[Math.min(xs.length - 1, Math.floor(p * xs.length))];
console.log('');
console.log(`Тюнер, open-strings.wav: ${hasTunerStep ? 'tunerStep (згасання на октаву, ADR-0031)' : 'tunerReading на кожен кадр'}`);
console.log('');
console.log('| Струна | Показів | З іншою струною | Медіана центів | Розкид центів (90-й − 10-й перцентиль) |');
console.log('|---|---|---|---|---|');
const readings = tunerReadings(frames, tuner.TUNINGS.standard, A4);
let total = 0;
let wrongTotal = 0;
for (const w of windows) {
  const inWindow = readings.filter((x) => x.t >= 1000 * w.from && x.t < 1000 * w.to);
  const right = inWindow.filter((x) => x.string === w.string).map((x) => x.cents).sort((a, b) => a - b);
  const wrong = inWindow.length - right.length;
  total += inWindow.length;
  wrongTotal += wrong;
  console.log(`| ${w.string} | ${inWindow.length} | ${wrong} (${pct(wrong, inWindow.length)}) | ${right.length ? q(right, 0.5).toFixed(1) : '—'} | ${right.length ? (q(right, 0.9) - q(right, 0.1)).toFixed(1) : '—'} |`);
}
console.log(`| усі | ${total} | ${wrongTotal} (${pct(wrongTotal, total)}) | | |`);
