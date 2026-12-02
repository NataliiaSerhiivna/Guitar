// П4: детектор і «слухаю» на GuitarSet 1.1.0 (Zenodo 3371780, CC BY 4.0). Таблиці docs/research/guitarset.md.
// Запуск: node tools/guitarset-eval.mjs <stats | listen> [тека]
//   stats  — опис анотацій без звуку: фрагменти, одиночні ноти й акорди, 3-тя струна, pitch_contour,
//            обидві половини розподілу SPLIT;
//   listen — лише фрагменти solo: той самий yinFrame + trackOnset + match, що в застосунку, на *_mic.wav;
//            точність, пропуски, зайві, влучання на октаву (усі одиночні, 3-тя струна, акорди окремо) і похибка
//            детектора в центах проти pitch_contour по струнах. Обидві половини SPLIT.
// Тека за замовчуванням — test/fixtures/private/guitarset (у git не потрапляє): .jams у ній або в annotation/,
// *_mic.wav у ній або в audio_mono-mic/.
// «До» П4 — та сама команда з доменом коміту abf0b3e: node tools/run-at-commit.mjs abf0b3e tools/guitarset-eval.mjs listen
import { createHash } from 'node:crypto';
import { access, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  G_STRING, OCTAVE_CENTS, SPLIT, breakdown, centsAgainstContour, centsStats, expectedFromExcerpt, halfOf, readJams, summarizeExcerpts,
} from './lib/guitarset.mjs';
import { decodeWav } from './lib/wav.mjs';
import { trackPitch } from './lib/pitch-track.mjs';
import { onsetsFromFrames, runAttempt } from './lib/listen-eval.mjs';
import { LISTEN_TOLERANCES } from '../src/domain/listening.js';
import { yinFrame } from '../src/domain/yin.js';

const [command, dir = 'test/fixtures/private/guitarset'] = process.argv.slice(2);

/** Усі .jams теки → фрагменти; будь-яка помилка зупиняє прогін і друкується разом з іншими. */
async function loadAll(/** @type {string} */ root) {
  const folder = await firstExisting([join(root, 'annotation'), root]);
  const files = (await readdir(folder)).filter((f) => f.endsWith('.jams')).sort();
  const hash = createHash('sha256');
  /** @type {import('./lib/guitarset.mjs').GsExcerpt[]} */
  const excerpts = [];
  /** @type {string[]} */
  const errors = [];
  for (const f of files) {
    const text = await readFile(join(folder, f));
    hash.update(f).update(text);
    const r = readJams(f, JSON.parse(text.toString('utf8')));
    if (r.ok) excerpts.push(r.excerpt);
    else errors.push(...r.errors);
  }
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exit(1);
  }
  return { excerpts, digest: hash.digest('hex').slice(0, 16) };
}

const fmt = (/** @type {number} */ x) => x.toLocaleString('uk-UA');
const pct = (/** @type {number} */ a, /** @type {number} */ b) => (b ? `${((100 * a) / b).toFixed(1)} %` : '—');

/** @param {string} label @param {ReturnType<typeof summarizeExcerpts>} s */
const row = (label, s) =>
  `| ${label} | ${s.excerpts} | ${(s.seconds / 60).toFixed(1)} | ${fmt(s.notes)} | ${fmt(s.single)} | ${fmt(s.chords)} | ${fmt(s.clean)} (${pct(s.clean, s.single + s.chords)}) | ${fmt(s.gNotes)} (${pct(s.gNotes, s.notes)}) | ${fmt(s.cleanG)} | ${s.withContours} | ${pct(s.contourVoiced, s.contourFrames)} |`;

async function stats() {
  const { excerpts, digest } = await loadAll(dir);
  const players = [...new Set(excerpts.map((x) => x.player))];
  console.log(`${dir}: ${excerpts.length} файлів .jams, sha256 (назви + вміст, перші 16) ${digest}; гітаристів ${players.length}: ${players.join(', ')}`);
  console.log(`Події: ноти з початками в межах 50 мс — одна подія; «чиста» — одиночна, на її початку не звучить інша нота.`);
  console.log('');
  console.log('| Частина | Фрагментів | Хвилин | Нот | Одиночних подій | Акордів | Чистих одиночних | Нот на 3-й струні (G) | Чистих на G | З pitch_contour (усі 6 струн) | Кадрів контуру з висотою |');
  console.log('|---|---|---|---|---|---|---|---|---|---|---|');
  const pick = (/** @type {(x: import('./lib/guitarset.mjs').GsExcerpt) => boolean} */ p) => summarizeExcerpts(excerpts.filter(p));
  console.log(row('усі', pick(() => true)));
  for (const mode of ['solo', 'comp']) console.log(row(mode, pick((x) => x.mode === mode)));
  for (const half of /** @type {const} */ (['tune', 'check'])) {
    for (const mode of ['solo', 'comp']) {
      console.log(row(`${half} (${SPLIT[half].join(', ')}), ${mode}`, pick((x) => halfOf(x.player) === half && x.mode === mode)));
    }
  }

  // Перевірка відображення струн: найнижча нота на кожній струні має бути не нижчою за відкриту струну
  // стандартного строю (GuitarSet записано в стандартному строї).
  const OPEN = [64, 59, 55, 50, 45, 40];
  console.log('');
  console.log('| Струна | Відкрита (MIDI) | Нот | Найнижча | Найвища | Нижче відкритої більш як на 0,5 |');
  console.log('|---|---|---|---|---|---|');
  for (let s = 1; s <= 6; s++) {
    const m = excerpts.flatMap((x) => x.notes).filter((n) => n.string === s).map((n) => n.midi);
    const below = m.filter((x) => x < OPEN[s - 1] - 0.5).length;
    console.log(`| ${s}${s === G_STRING ? ' (G)' : ''} | ${OPEN[s - 1]} | ${fmt(m.length)} | ${Math.min(...m).toFixed(2)} | ${Math.max(...m).toFixed(2)} | ${below} |`);
  }
}

/** Перша тека чи файл зі списку, що існує. */
async function firstExisting(/** @type {string[]} */ paths) {
  for (const p of paths) {
    try {
      await access(p);
      return p;
    } catch {
      // немає — наступний
    }
  }
  throw new Error(`Немає жодного з: ${paths.join(', ')}`);
}

const A4 = 440;

/** Прогін одного фрагмента solo: спроба «слухаю» і похибка кадрів у центах проти контуру. */
async function listenExcerpt(/** @type {import('./lib/guitarset.mjs').GsExcerpt} */ x) {
  const wav = await firstExisting([join(dir, `${x.id}_mic.wav`), join(dir, 'audio_mono-mic', `${x.id}_mic.wav`)]);
  const { sampleRate, samples } = decodeWav(new Uint8Array(await readFile(wav)));
  const frames = trackPitch(samples, sampleRate);
  const { expected, meta } = expectedFromExcerpt(x);
  const tol = { a4: A4, ...LISTEN_TOLERANCES };
  const { attempt, summary } = runAttempt(expected, onsetsFromFrames(frames, tol), tol);
  const windowMs = (1000 * yinFrame(sampleRate).window) / sampleRate;
  return { parts: breakdown(meta, attempt), extras: summary.extras, cents: centsAgainstContour(frames, x.contours, windowMs) };
}

async function listen() {
  const { excerpts, digest } = await loadAll(dir);
  const solo = excerpts.filter((x) => x.mode === 'solo');
  console.log(`${dir}: solo ${solo.length} фрагментів, sha256 анотацій ${digest}; LISTEN_TOLERANCES ${JSON.stringify(LISTEN_TOLERANCES)}; A4 = ${A4}`);
  /** @type {Record<string, Awaited<ReturnType<typeof listenExcerpt>>[]>} */
  const byHalf = { tune: [], check: [] };
  for (const [k, x] of solo.entries()) {
    byHalf[halfOf(x.player)].push(await listenExcerpt(x));
    if ((k + 1) % 30 === 0) console.error(`… ${k + 1}/${solo.length}`);
  }

  const sum = (/** @type {Awaited<ReturnType<typeof listenExcerpt>>[]} */ rs, /** @type {'single' | 'g' | 'chord'} */ part) =>
    rs.reduce((a, r) => ({ events: a.events + r.parts[part].events, hits: a.hits + r.parts[part].hits, octave: a.octave + r.parts[part].octave, skipped: a.skipped + r.parts[part].skipped }), { events: 0, hits: 0, octave: 0, skipped: 0 });
  console.log('');
  console.log('### «Слухаю»: події solo');
  console.log('');
  console.log('| Половина | Група | Подій | Влучено | Пропущено | Курсор не дійшов | Влучань на октаву (від влучених) | Зайвих (на весь фрагмент) |');
  console.log('|---|---|---|---|---|---|---|---|');
  for (const half of /** @type {const} */ (['tune', 'check'])) {
    const rs = byHalf[half];
    const extras = rs.reduce((a, r) => a + r.extras, 0);
    for (const [part, label] of /** @type {const} */ ([['single', 'одиночні, усі струни'], ['g', 'одиночні на 3-й струні (G)'], ['chord', 'акорди (поза MVP, ADR-0011)']])) {
      const s = sum(rs, part);
      console.log(`| ${half} (${SPLIT[half].join(', ')}) | ${label} | ${fmt(s.events)} | ${pct(s.hits, s.events)} | ${pct(s.skipped, s.events)} | ${pct(s.events - s.hits - s.skipped, s.events)} | ${pct(s.octave, s.hits)} | ${part === 'single' ? fmt(extras) : ''} |`);
    }
  }

  console.log('');
  console.log('### Детектор проти pitch_contour: кадри, де звучить рівно одна струна');
  console.log('');
  console.log(`| Половина | Струна | Кадрів | Медіана |центів| | 90-й перцентиль |центів| | На октаву | Інша помилка (> ${OCTAVE_CENTS} центів) |`);
  console.log('|---|---|---|---|---|---|---|');
  for (const half of /** @type {const} */ (['tune', 'check'])) {
    const all = byHalf[half].flatMap((r) => r.cents);
    for (const s of [1, 2, 3, 4, 5, 6, 0]) {
      const c = centsStats(all.filter((x) => s === 0 || x.string === s).map((x) => x.cents));
      console.log(`| ${half} | ${s === 0 ? 'усі' : `${s}${s === G_STRING ? ' (G)' : ''}`} | ${fmt(c.frames)} | ${c.median.toFixed(1)} | ${c.p90.toFixed(1)} | ${pct(c.octave, c.frames)} | ${pct(c.other, c.frames)} |`);
    }
  }
}

/** Команди за назвою (правило 5: таблиця, а не ланцюжок `if`). */
const COMMANDS = Object.freeze({ stats, listen });

const run = COMMANDS[/** @type {keyof typeof COMMANDS} */ (command)];
if (!run) {
  console.error(`Використання: node tools/guitarset-eval.mjs <${Object.keys(COMMANDS).join(' | ')}> [тека з .jams]`);
  process.exit(2);
}
await run();
