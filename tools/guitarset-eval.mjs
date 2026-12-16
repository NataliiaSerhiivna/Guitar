// П4: детектор і «слухаю» на GuitarSet 1.1.0 (Zenodo 3371780, CC BY 4.0). Таблиці docs/research/guitarset.md.
// Запуск: node tools/guitarset-eval.mjs <stats | listen | tuner | onsets | sync | resync> [тека] [--half tune|check] [--rise-db 3,6,10]
//        [--trace <фрагмент>]
//   stats  — опис анотацій без звуку: фрагменти, одиночні ноти й акорди, 3-тя струна, pitch_contour,
//            обидві половини розподілу SPLIT;
//   listen — лише фрагменти solo: той самий yinFrame + trackOnset + match, що в застосунку, на *_mic.wav;
//            точність, пропуски, зайві, влучання на октаву (усі одиночні, 3-тя струна, акорди окремо) і похибка
//            детектора в центах проти pitch_contour по струнах. Обидві половини SPLIT;
//   tuner  — лише solo: показ тюнера (як у застосунку: після П4 — `tunerStep`, до П4 — кожен кадр) проти
//            pitch_contour на кадрах, де звучить рівно одна струна (П4, research/guitarset.md, розділ 6);
//   onsets — лише solo, лише домен після П4: які початки прибрало б правило продовження (`octaveContinuation`,
//            ADR-0030; поріг — `TUNER_TOLERANCES.riseDb`) — стрибок 0 чи 12 півтонів і чи є в анотації нота
//            тієї самої висоти поруч. Це розбір, чому правило відхилено для «слухаю».
//   sync   — лише solo, допуски застосунку: як курсор `match` втрачає синхронізацію з грою (П5, tools/lib/cursor-sync.mjs):
//            епізоди втрати, сценарій останнього, долі подій прольоту, чи чути правильні ноти після втрати, траси;
//            `--trace <фрагмент>` — траса лише цього фрагмента (назва без .jams, напр. 00_Jazz2-187-F#_solo).
//   resync — лише solo: критерії П5 за анотацією (`syncMetrics`): події з загубленим курсором, підтверджені влучання,
//            хибні перескоки; довідка — «влучено», «не дійшов», зайві; допуски застосунку. Відхилена прив'язка з
//            сіткою `resyncRun` — tools/proto/resync-v1/eval.mjs (ADR-0032).
// --half — лише одна половина розподілу: підбір П4 — лише на `tune`, `check` проганяється один раз наприкінці.
// --rise-db — сітка підбору П4 (ADR-0030): «слухаю» з правилом продовження (`continueDecay`) і цим порогом, по
// рядку на значення, кадри детектора рахуються один раз. Правило для «слухаю» відхилено за `check`, тож без
// прапорця — допуски застосунку (без правила), і колонка — «—». З доменом до П4 правила немає взагалі. Відкинутий тюнер з медіаною (ADR-0031) —
// tools/proto/tuner-median/eval.mjs.
// Тека за замовчуванням — test/fixtures/private/guitarset (у git не потрапляє): .jams у ній або в annotation/,
// *_mic.wav у ній або в audio_mono-mic/.
// «До» П4 — та сама команда з доменом коміту abf0b3e: node tools/run-at-commit.mjs abf0b3e tools/guitarset-eval.mjs listen
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { access, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  G_STRING, OCTAVE_CENTS, SPLIT, breakdown, centsAgainstContour, centsStats, expectedFromExcerpt, groupEvents, halfOf, readJams, summarizeExcerpts,
} from './lib/guitarset.mjs';
import { decodeWav } from './lib/wav.mjs';
import { trackPitch } from './lib/pitch-track.mjs';
import { onsetsFromFrames, runAttempt } from './lib/listen-eval.mjs';
import { hasTunerStep, tunerReadings } from './lib/tuner-eval.mjs';
import { SCENARIOS, criteriaCounts, diagnoseExcerpt, printCriteria, syncMetrics } from './lib/cursor-sync.mjs';
import { LISTEN_TOLERANCES } from '../src/domain/listening.js';
import * as tunerDomain from '../src/domain/tuner.js';
import { yinFrame } from '../src/domain/yin.js';
import { midiToNoteName } from '../src/domain/pitch.js';

/** Допуски тюнера (ADR-0031); у домені до П4 їх немає. @type {any} */
const TUNER = /** @type {any} */ (tunerDomain).TUNER_TOLERANCES;

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: { half: { type: 'string' }, 'rise-db': { type: 'string' }, trace: { type: 'string' } },
});
const [command, dir = 'test/fixtures/private/guitarset'] = positionals;
/** Половини для прогону: обидві або одна з `--half`. */
const HALVES = /** @type {('tune' | 'check')[]} */ (flags.half ? [flags.half] : ['tune', 'check']);
if (!HALVES.every((h) => h === 'tune' || h === 'check')) {
  console.error(`--half: tune або check, а не ${flags.half}`);
  process.exit(2);
}
/** @type {(number | undefined)[]} */
const RISE_GRID = flags['rise-db'] ? flags['rise-db'].split(',').map(Number) : [undefined];
if (RISE_GRID.some((x) => x !== undefined && !Number.isFinite(x))) {
  console.error(`--rise-db: числа через кому, а не ${flags['rise-db']}`);
  process.exit(2);
}
const shown = (/** @type {number | undefined} */ x) => (x === undefined ? '—' : String(x));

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

/** Кадри детектора фрагмента solo (той самий yinFrame, що в застосунку) і тривалість вікна, мс. */
async function excerptFrames(/** @type {import('./lib/guitarset.mjs').GsExcerpt} */ x) {
  const wav = await firstExisting([join(dir, `${x.id}_mic.wav`), join(dir, 'audio_mono-mic', `${x.id}_mic.wav`)]);
  const { sampleRate, samples } = decodeWav(new Uint8Array(await readFile(wav)));
  return { frames: trackPitch(samples, sampleRate), windowMs: (1000 * yinFrame(sampleRate).window) / sampleRate };
}

/** Прогін одного фрагмента solo: спроба «слухаю» на кожне значення сітки `riseDb` і похибка кадрів проти контуру. */
async function listenExcerpt(/** @type {import('./lib/guitarset.mjs').GsExcerpt} */ x) {
  const { frames, windowMs } = await excerptFrames(x);
  const { expected, meta } = expectedFromExcerpt(x);
  const runs = RISE_GRID.map((riseDb) => {
    const tol = { a4: A4, ...LISTEN_TOLERANCES, ...(riseDb === undefined ? {} : { continueDecay: true, riseDb }) };
    const onsets = onsetsFromFrames(frames, tol);
    const { attempt, summary } = runAttempt(expected, onsets, tol);
    return { parts: breakdown(meta, attempt), extras: summary.extras, trace: JSON.stringify([x.id, onsets, attempt.statuses]) };
  });
  return { runs, cents: centsAgainstContour(frames, x.contours, windowMs) };
}

/** Фрагменти solo вибраних половин, по половинах; прогрес — у stderr. */
async function soloByHalf(/** @type {<T>(x: import('./lib/guitarset.mjs').GsExcerpt) => Promise<any>} */ run) {
  const { excerpts, digest } = await loadAll(dir);
  const solo = excerpts.filter((x) => x.mode === 'solo' && HALVES.includes(halfOf(x.player)));
  /** @type {Record<string, any[]>} */
  const byHalf = { tune: [], check: [] };
  for (const [k, x] of solo.entries()) {
    byHalf[halfOf(x.player)].push(await run(x));
    if ((k + 1) % 30 === 0) console.error(`… ${k + 1}/${solo.length}`);
  }
  return { byHalf, digest, count: solo.length };
}

async function listen() {
  const { byHalf, digest, count } = await soloByHalf(listenExcerpt);
  console.log(`${dir}: solo ${count} фрагментів (${HALVES.join(', ')}), sha256 анотацій ${digest}; LISTEN_TOLERANCES ${JSON.stringify(LISTEN_TOLERANCES)}; A4 = ${A4}`);

  /** @param {any[]} rs @param {number} g @param {'single' | 'g' | 'chord'} part */
  const sum = (rs, g, part) =>
    rs.reduce((a, r) => {
      const p = r.runs[g].parts[part];
      return { events: a.events + p.events, hits: a.hits + p.hits, octave: a.octave + p.octave, skipped: a.skipped + p.skipped };
    }, { events: 0, hits: 0, octave: 0, skipped: 0 });
  console.log('');
  console.log('### «Слухаю»: події solo');
  console.log('');
  console.log('| Половина | riseDb | Група | Подій | Влучено | Пропущено | Курсор не дійшов | Влучань на октаву (від влучених) | Зайвих (на весь фрагмент) |');
  console.log('|---|---|---|---|---|---|---|---|---|');
  for (const half of HALVES) {
    const rs = byHalf[half];
    for (const [g, riseDb] of RISE_GRID.entries()) {
      const extras = rs.reduce((a, r) => a + r.runs[g].extras, 0);
      for (const [part, label] of /** @type {const} */ ([['single', 'одиночні, усі струни'], ['g', 'одиночні на 3-й струні (G)'], ['chord', 'акорди (поза MVP, ADR-0011)']])) {
        const s = sum(rs, g, part);
        console.log(`| ${half} (${SPLIT[half].join(', ')}) | ${shown(riseDb)} | ${label} | ${fmt(s.events)} | ${pct(s.hits, s.events)} | ${pct(s.skipped, s.events)} | ${pct(s.events - s.hits - s.skipped, s.events)} | ${pct(s.octave, s.hits)} | ${part === 'single' ? fmt(extras) : ''} |`);
      }
    }
  }

  // Відбиток кожної події: початки нот (час, нота) і стан кожної очікуваної події в кожному фрагменті. Однаковий
  // відбиток двох прогонів — збіг до події, а не лише відсотків (П4: «слухаю» без правила = abf0b3e).
  console.log('');
  for (const half of HALVES) {
    for (const [g, riseDb] of RISE_GRID.entries()) {
      const hash = createHash('sha256');
      for (const r of byHalf[half]) hash.update(r.runs[g].trace);
      console.log(`Відбиток початків і станів подій (sha256), ${half}, riseDb ${shown(riseDb)}: ${hash.digest('hex').slice(0, 16)}`);
    }
  }

  console.log('');
  console.log('### Детектор проти pitch_contour: кадри, де звучить рівно одна струна');
  console.log('');
  centsTable(byHalf, 'Половина', (half) => [{ label: half, pick: (r) => r.cents }]);
}

/**
 * Таблиця похибки в центах по струнах: для кожної половини — групи рядків (підпис і які кадри брати з фрагмента).
 * @param {Record<string, any[]>} byHalf
 * @param {string} groupHeader
 * @param {(half: string) => { label: string, pick: (r: any) => { string: number, cents: number }[] }[]} groups
 */
function centsTable(byHalf, groupHeader, groups) {
  console.log(`| ${groupHeader} | Струна | Кадрів | Медіана |центів| | 90-й перцентиль |центів| | На октаву | Інша помилка (> ${OCTAVE_CENTS} центів) |`);
  console.log('|---|---|---|---|---|---|---|');
  for (const half of HALVES) {
    for (const { label, pick } of groups(half)) {
      const all = byHalf[half].flatMap(pick);
      for (const s of [1, 2, 3, 4, 5, 6, 0]) {
        const c = centsStats(all.filter((x) => s === 0 || x.string === s).map((x) => x.cents));
        console.log(`| ${label} | ${s === 0 ? 'усі' : `${s}${s === G_STRING ? ' (G)' : ''}`} | ${fmt(c.frames)} | ${c.median.toFixed(1)} | ${c.p90.toFixed(1)} | ${pct(c.octave, c.frames)} | ${pct(c.other, c.frames)} |`);
      }
    }
  }
}

/** Тюнер на фрагменті solo: показ на кожен кадр з висотою проти контуру, лише кадри, де звучить рівно одна струна. */
async function tunerExcerpt(/** @type {import('./lib/guitarset.mjs').GsExcerpt} */ x) {
  const { frames, windowMs } = await excerptFrames(x);
  const shownHz = new Map(tunerReadings(frames, tunerDomain.TUNINGS.standard, A4).map((r) => [r.t, r.hz]));
  const asShown = frames.map((f) => ({ t: f.t, pitch: f.pitch ? { hz: /** @type {number} */ (shownHz.get(f.t)) } : null }));
  return { cents: centsAgainstContour(asShown, x.contours, windowMs) };
}

async function tuner() {
  const { byHalf, digest, count } = await soloByHalf(tunerExcerpt);
  console.log(`${dir}: solo ${count} фрагментів (${HALVES.join(', ')}), sha256 анотацій ${digest}; ${hasTunerStep ? 'tunerStep (ADR-0031)' : 'tunerReading на кожен кадр (до П4)'}; ${TUNER ? `TUNER_TOLERANCES ${JSON.stringify(TUNER)}` : `LISTEN_TOLERANCES ${JSON.stringify(LISTEN_TOLERANCES)}`}; A4 = ${A4}`);
  console.log('');
  console.log('### Тюнер проти pitch_contour: показ на кадрах, де звучить рівно одна струна');
  console.log('');
  centsTable(byHalf, 'Половина', (half) => [{ label: half, pick: (r) => r.cents }]);
}

/**
 * Початки, які прибирає правило продовження: різниця з початками без правила (допуски «слухаю»).
 * Справжня нота — в анотації є нота тієї самої висоти (найближче ціле MIDI), що починається не далі `REAL_NOTE_MS`
 * від початку серії (час кадру — кінець вікна, тож від нього віднімається пів вікна).
 */
const REAL_NOTE_MS = 80;
async function onsetsExcerpt(/** @type {import('./lib/guitarset.mjs').GsExcerpt} */ x) {
  const { frames, windowMs } = await excerptFrames(x);
  const tol = { a4: A4, ...LISTEN_TOLERANCES };
  const all = onsetsFromFrames(frames, tol);
  const kept = new Set(onsetsFromFrames(frames, { ...tol, continueDecay: true, riseDb: TUNER.riseDb }).map((o) => `${o.t}:${o.midi}`));
  /** @type {Record<string, number>} */
  const counts = {};
  /** @type {{ midi: number } | null} */
  let previous = null;
  for (const o of all) {
    if (kept.has(`${o.t}:${o.midi}`)) {
      previous = o;
      continue;
    }
    const jump = previous ? Math.abs(o.midi - previous.midi) : -1;
    const real = x.notes.some((n) => Math.round(n.midi) === o.midi && Math.abs(1000 * n.t - (o.t - windowMs / 2)) <= REAL_NOTE_MS);
    const key = `${jump}|${real ? 'справжня' : 'немає в анотації'}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return { counts, total: all.length };
}

async function onsets() {
  if (!TUNER) {
    console.error('onsets — лише з доменом після П4 (немає TUNER_TOLERANCES)');
    process.exit(2);
  }
  const { byHalf, digest, count } = await soloByHalf(onsetsExcerpt);
  console.log(`${dir}: solo ${count} фрагментів (${HALVES.join(', ')}), sha256 анотацій ${digest}; LISTEN_TOLERANCES ${JSON.stringify(LISTEN_TOLERANCES)}; поріг правила riseDb ${TUNER.riseDb} (TUNER_TOLERANCES); справжня нота — та сама висота в анотації в межах ${REAL_NOTE_MS} мс`);
  console.log('');
  console.log('| Половина | Початків без правила | Прибрано | Стрибок від звучної ноти, півтонів | Нота в анотації | Скільки |');
  console.log('|---|---|---|---|---|---|');
  for (const half of HALVES) {
    /** @type {Record<string, number>} */
    const counts = {};
    let total = 0;
    for (const r of byHalf[half]) {
      total += r.total;
      for (const [k, n] of Object.entries(r.counts)) counts[k] = (counts[k] ?? 0) + n;
    }
    const removed = Object.values(counts).reduce((a, n) => a + n, 0);
    for (const k of Object.keys(counts).sort()) {
      const [jump, real] = k.split('|');
      console.log(`| ${half} | ${fmt(total)} | ${fmt(removed)} | ${jump} | ${real} | ${fmt(counts[k])} |`);
    }
  }
}

/** Синхронізація курсора на фрагменті solo (П5): розбір `diagnoseExcerpt` з допусками застосунку. */
async function syncExcerpt(/** @type {import('./lib/guitarset.mjs').GsExcerpt} */ x) {
  const { frames, windowMs } = await excerptFrames(x);
  const { expected, meta } = expectedFromExcerpt(x);
  const eventMs = groupEvents(x.notes).map((e) => 1000 * e.t);
  const tol = { a4: A4, ...LISTEN_TOLERANCES };
  const d = diagnoseExcerpt(expected, eventMs, onsetsFromFrames(frames, tol), windowMs, tol, meta.map((m) => m.chord));
  return { id: x.id, expected, eventMs, ...d };
}

const noteNames = (/** @type {number[]} */ ms) => ms.map(midiToNoteName).join('+');

/** Траса навколо початку останнього епізоду: очікувані події і вердикт кожного початку з подією, яку грають. */
function printTrace(/** @type {any} */ r) {
  const k = r.final ? r.final.from : r.steps.length - 1;
  const steps = r.steps.slice(Math.max(0, k - 6), k + 6);
  console.log('```');
  console.log(`${r.id}: курсор не дійшов до ${r.unreached} з ${r.expected.length} подій; сценарій — ${r.scenario ?? '—'}`);
  if (r.final) {
    const start = r.steps[r.final.from];
    console.log(`загублено на ${(start.at / 1000).toFixed(2)} с: курсор на події ${start.cursor}, грають подію ${start.truth}`);
    console.log(`проліт: ${r.fates.map((/** @type {any} */ f) => `${f.event} ${noteNames(r.expected[f.event].required)} ${f.fate}${f.chord ? ' (акорд)' : ''}`).join('; ')}`);
  }
  console.log('час, с | почуто | вердикт | курсор → подія (ноти) | грають подію (ноти)');
  for (const s of steps) {
    const v = s.verdict;
    const verdict = v.kind === 'hit' ? `hit ${v.event} (${noteNames(r.expected[v.event].required)})${v.skipped.length ? `, пропущено ${v.skipped.length}` : ''}` : v.kind;
    const truth = s.truth >= 0 ? `${s.truth} (${noteNames(r.expected[s.truth].required)})` : '—';
    console.log(`${(s.at / 1000).toFixed(2)} | ${midiToNoteName(s.onset.midi)} | ${verdict} | ${s.cursor} (${noteNames(r.expected[s.cursor]?.required ?? [])}) | ${truth}${s.truth - s.cursor > LISTEN_TOLERANCES.lookahead ? ' ← загублено' : ''}`);
  }
  console.log('```');
}

async function sync() {
  const { byHalf, digest, count } = await soloByHalf(syncExcerpt);
  console.log(`${dir}: solo ${count} фрагментів (${HALVES.join(', ')}), sha256 анотацій ${digest}; LISTEN_TOLERANCES ${JSON.stringify(LISTEN_TOLERANCES)}; A4 = ${A4}`);
  if (flags.trace) {
    const r = Object.values(byHalf).flat().find((x) => x.id === flags.trace);
    if (!r) {
      console.error(`--trace: фрагмента ${flags.trace} немає у вибраних половинах`);
      process.exit(2);
    }
    printTrace(r);
    return;
  }
  const sumOf = (/** @type {any[]} */ rs, /** @type {string} */ key) => rs.reduce((a, r) => a + r[key], 0);

  console.log('');
  console.log('### Епізоди втрати');
  console.log('');
  console.log('| Половина | Фрагментів | З епізодом втрати | Епізодів | З них курсор повернувся | Подій курсор не дійшов (усі) | З них одиночних | Влучань, коли курсор загублено (від усіх влучань) | Початків, коли курсор попереду гри більш як на подію (від усіх) |');
  console.log('|---|---|---|---|---|---|---|---|---|');
  for (const half of HALVES) {
    const rs = byHalf[half];
    const episodes = rs.reduce((a, r) => a + r.episodes.length, 0);
    console.log(`| ${half} | ${rs.length} | ${rs.filter((r) => r.episodes.length).length} | ${fmt(episodes)} | ${fmt(sumOf(rs, 'recovered'))} | ${fmt(sumOf(rs, 'unreached'))} | ${fmt(sumOf(rs, 'unreachedSingle'))} | ${fmt(sumOf(rs, 'lostHits'))} (${pct(sumOf(rs, 'lostHits'), sumOf(rs, 'hits'))}) | ${fmt(sumOf(rs, 'aheadSteps'))} (${pct(sumOf(rs, 'aheadSteps'), rs.reduce((a, r) => a + r.steps.length, 0))}) |`);
  }

  const labels = { ...Object.fromEntries(SCENARIOS.map((s) => [s.key, s.label])), end: 'курсор синхронний до останнього почутого початку (не почуто кінець)' };
  console.log('');
  console.log('### Сценарій останнього епізоду (після якого курсор не повернувся)');
  console.log('');
  console.log('| Половина | Сценарій | Фрагментів | Подій курсор не дійшов (усі) | Одиночних | Частка одиночних, до яких курсор не дійшов |');
  console.log('|---|---|---|---|---|---|');
  for (const half of HALVES) {
    const rs = byHalf[half].filter((r) => r.scenario);
    const total = sumOf(rs, 'unreachedSingle');
    for (const key of Object.keys(labels)) {
      const g = rs.filter((r) => r.scenario === key);
      if (g.length) console.log(`| ${half} | ${key}: ${labels[/** @type {keyof typeof labels} */ (key)]} | ${g.length} | ${fmt(sumOf(g, 'unreached'))} | ${fmt(sumOf(g, 'unreachedSingle'))} | ${pct(sumOf(g, 'unreachedSingle'), total)} |`);
    }
  }

  console.log('');
  console.log('### Долі подій прольоту на початку останнього епізоду');
  console.log('');
  console.log('| Половина | Доля | Одиночних | Акордів |');
  console.log('|---|---|---|---|');
  for (const half of HALVES) {
    const fates = byHalf[half].flatMap((r) => r.fates);
    for (const fate of ['silent', 'silent-repeat', 'ringing', 'alias', 'beyond', 'wrong']) {
      const f = fates.filter((/** @type {any} */ x) => x.fate === fate);
      console.log(`| ${half} | ${fate} | ${fmt(f.filter((/** @type {any} */ x) => !x.chord).length)} | ${fmt(f.filter((/** @type {any} */ x) => x.chord).length)} |`);
    }
  }

  console.log('');
  console.log('### Після останньої втрати: чи чути правильні ноти');
  console.log('');
  console.log('| Половина | Початків після втрати | Висота точно як у події, яку грають | Серій із ≥ 2 таких на подіях поспіль | З них ≥ 3 |');
  console.log('|---|---|---|---|---|');
  for (const half of HALVES) {
    const rs = byHalf[half];
    console.log(`| ${half} | ${fmt(sumOf(rs, 'afterOnsets'))} | ${fmt(sumOf(rs, 'afterRight'))} (${pct(sumOf(rs, 'afterRight'), sumOf(rs, 'afterOnsets'))}) | ${fmt(sumOf(rs, 'runs2'))} | ${fmt(sumOf(rs, 'runs3'))} |`);
  }

  // Траса на кожен сценарій: фрагмент, де через нього втрачено найбільше одиночних подій.
  for (const half of HALVES) {
    for (const key of Object.keys(labels)) {
      const worst = byHalf[half].filter((r) => r.scenario === key).sort((a, b) => b.unreachedSingle - a.unreachedSingle)[0];
      if (!worst) continue;
      console.log('');
      console.log(`#### Траса: ${half}, ${key}`);
      console.log('');
      printTrace(worst);
    }
  }
}

/** Критерії П5 на фрагменті solo: `syncMetrics` з допусками застосунку. */
async function resyncExcerpt(/** @type {import('./lib/guitarset.mjs').GsExcerpt} */ x) {
  const { frames, windowMs } = await excerptFrames(x);
  const { expected, meta } = expectedFromExcerpt(x);
  const eventMs = groupEvents(x.notes).map((e) => 1000 * e.t);
  const tol = { a4: A4, ...LISTEN_TOLERANCES };
  const onsets = onsetsFromFrames(frames, tol);
  const m = syncMetrics(expected, eventMs, onsets, windowMs, tol, meta.map((c) => c.chord));
  return { counts: criteriaCounts(m), trace: JSON.stringify([x.id, onsets, m.attempt.statuses]) };
}

async function resync() {
  const { byHalf, digest, count } = await soloByHalf(resyncExcerpt);
  console.log(`${dir}: solo ${count} фрагментів (${HALVES.join(', ')}), sha256 анотацій ${digest}; LISTEN_TOLERANCES ${JSON.stringify(LISTEN_TOLERANCES)}; A4 = ${A4}`);
  console.log('');
  printCriteria(HALVES.map((half) => ({ label: half, counts: byHalf[half].map((r) => r.counts) })));
  console.log('');
  for (const half of HALVES) {
    const hash = createHash('sha256');
    for (const r of byHalf[half]) hash.update(r.trace);
    console.log(`Відбиток початків і станів подій (sha256), ${half}: ${hash.digest('hex').slice(0, 16)}`);
  }
}

/** Команди за назвою (правило 5: таблиця, а не ланцюжок `if`). */
const COMMANDS = Object.freeze({ stats, listen, tuner, onsets, sync, resync });

const run = COMMANDS[/** @type {keyof typeof COMMANDS} */ (command)];
if (!run) {
  console.error(`Використання: node tools/guitarset-eval.mjs <${Object.keys(COMMANDS).join(' | ')}> [тека з .jams]`);
  process.exit(2);
}
await run();
