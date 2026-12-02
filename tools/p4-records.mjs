// П4: «слухаю» і тюнер на трьох записах користувачки — одна таблиця для «до» і «після» (research/guitarset.md, розділ 4).
// Запуск: node tools/p4-records.mjs
// «До» — той самий скрипт з доменом коміту abf0b3e: node tools/run-at-commit.mjs abf0b3e tools/p4-records.mjs
// Записи приватні (test/fixtures/private/audio/, у git не потрапляють); очікувані ноти — таби:
// movchaty-intro — ручна фікстура тактів 1–4 (як у research/listening.md), open-strings і string1-frets —
// test/fixtures/listen/*.json (по одній ноті на такт, у порядку гри).
import { readFile } from 'node:fs/promises';
import { decodeWav } from './lib/wav.mjs';
import { trackPitch } from './lib/pitch-track.mjs';
import { mutationSensitivity, onsetsFromFrames, runAttempt } from './lib/listen-eval.mjs';
import { expectedSequence, LISTEN_TOLERANCES } from '../src/domain/listening.js';
import * as tuner from '../src/domain/tuner.js';

const A4 = 440;
const AUDIO = 'test/fixtures/private/audio';
const RECORDS = Object.freeze([
  { wav: 'movchaty-intro.wav', tab: 'test/fixtures/private/movchaty-bars-1-4.json', bars: { fromBar: 1, toBar: 4 } },
  { wav: 'open-strings.wav', tab: 'test/fixtures/listen/open-strings.json', bars: {} },
  { wav: 'string1-frets.wav', tab: 'test/fixtures/listen/string1-frets.json', bars: {} },
]);

const pct = (/** @type {number} */ a, /** @type {number} */ b) => (b ? `${((100 * a) / b).toFixed(1)} %` : '—');
const load = async (/** @type {string} */ wav) => {
  const { sampleRate, samples } = decodeWav(new Uint8Array(await readFile(`${AUDIO}/${wav}`)));
  return trackPitch(samples, sampleRate);
};

console.log(`LISTEN_TOLERANCES ${JSON.stringify(LISTEN_TOLERANCES)}; A4 = ${A4}`);
console.log('');
console.log('| Запис | Подій | Початків нот | Точність | Пропуски | Зайві | На октаву | Знайдено «не зіграно» | Знайдено «не той лад» | Хибні тривоги |');
console.log('|---|---|---|---|---|---|---|---|---|---|');
for (const r of RECORDS) {
  const expected = expectedSequence(JSON.parse(await readFile(r.tab, 'utf8')), r.bars);
  const tol = { a4: A4, ...LISTEN_TOLERANCES };
  const onsets = onsetsFromFrames(await load(r.wav), tol);
  const { summary: s } = runAttempt(expected, onsets, tol);
  const m = mutationSensitivity(expected, onsets, tol);
  console.log(`| ${r.wav} | ${s.required} | ${onsets.length} | ${pct(s.hits, s.required)} | ${s.skipped} | ${s.extras} | ${s.octaveHits} | ${m.missing.found}/${m.targets} | ${m.wrong.found}/${m.targets} | ${m.missing.collateral + m.wrong.collateral} |`);
}

// Тюнер на відкритих струнах: у вікні кожної струни — частка показів з іншою струною і розкид центів.
// Якщо домен уміє згладжувати (`tunerStep`, після П4) — так, як застосунок; інакше кожен кадр окремо,
// як застосунок до П4 (`tunerReading` на кожну висоту).
const { windows } = JSON.parse(await readFile('docs/research/data/open-strings-windows.json', 'utf8'));
const frames = await load('open-strings.wav');
const tuning = tuner.TUNINGS.standard;
/** @type {any} */
const t = tuner;
let state = t.createTunerState?.();
/** @type {{ t: number, reading: { string: number, cents: number } | null }[]} */
const readings = frames
  .filter((f) => f.pitch)
  .map((f) => {
    const p = /** @type {{ hz: number, rms?: number }} */ (f.pitch);
    if (!t.tunerStep) return { t: f.t, reading: tuner.tunerReading(p.hz, tuning, A4) };
    const r = t.tunerStep(state, { hz: p.hz, t: f.t, rms: p.rms }, tuning, A4);
    state = r.state;
    return { t: f.t, reading: r.reading };
  });
const q = (/** @type {number[]} */ xs, /** @type {number} */ p) => xs[Math.min(xs.length - 1, Math.floor(p * xs.length))];
console.log('');
console.log(`Тюнер, open-strings.wav: ${t.tunerStep ? 'tunerStep (згладжування в домені)' : 'tunerReading на кожен кадр'}`);
console.log('');
console.log('| Струна | Показів | З іншою струною | Медіана центів | Розкид центів (90-й − 10-й перцентиль) |');
console.log('|---|---|---|---|---|');
let total = 0;
let wrongTotal = 0;
for (const w of windows) {
  const shown = readings.filter((x) => x.t >= 1000 * w.from && x.t < 1000 * w.to && x.reading);
  const right = shown.filter((x) => x.reading?.string === w.string).map((x) => /** @type {{ cents: number }} */ (x.reading).cents).sort((a, b) => a - b);
  const wrong = shown.length - right.length;
  total += shown.length;
  wrongTotal += wrong;
  console.log(`| ${w.string} | ${shown.length} | ${wrong} (${pct(wrong, shown.length)}) | ${right.length ? q(right, 0.5).toFixed(1) : '—'} | ${right.length ? (q(right, 0.9) - q(right, 0.1)).toFixed(1) : '—'} |`);
}
console.log(`| усі | ${total} | ${wrongTotal} (${pct(wrongTotal, total)}) | | |`);
