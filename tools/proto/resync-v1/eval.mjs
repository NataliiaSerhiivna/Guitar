// Відхилений варіант П5 — повторна прив'язка курсора (В1, ADR-0032) зі знімком домену поруч (listening.js).
// Таблиці research/guitarset.md, розділ 8. Критерії К1–К4 зафіксовано до коду (там само).
// Запуск: node tools/proto/resync-v1/eval.mjs [--half tune|check] [--resync-k 0,3,4] (за замовчуванням tune і 0,3,4)
// Друкує: (1) GuitarSet solo вибраної половини — критерії П5 (`syncMetrics`) на кожне `resyncRun`, 0 — без прив'язки
// (збігається з доменом застосунку до події: відбиток той самий, що в `node tools/guitarset-eval.mjs resync`);
// (2) три записи користувачки — точність і штучні помилки (як tools/p4-records.mjs) на кожне `resyncRun`.
import { createHash } from 'node:crypto';
import { access, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { expectedFromExcerpt, groupEvents, halfOf, readJams } from '../../lib/guitarset.mjs';
import { decodeWav } from '../../lib/wav.mjs';
import { trackPitch } from '../../lib/pitch-track.mjs';
import { mutationSensitivity, onsetsFromFrames, runAttempt } from '../../lib/listen-eval.mjs';
import { criteriaCounts, printCriteria, syncMetrics } from '../../lib/cursor-sync.mjs';
import { yinFrame } from '../../../src/domain/yin.js';
import { LISTEN_TOLERANCES, createAttempt, expectedSequence, match } from './listening.js';

const { values } = parseArgs({ options: { half: { type: 'string', default: 'tune' }, 'resync-k': { type: 'string', default: '0,3,4' } } });
const GRID = values['resync-k'].split(',').map(Number);
if (!['tune', 'check'].includes(values.half) || GRID.some((k) => !(Number.isInteger(k) && k >= 0))) {
  console.error('--half tune|check, --resync-k — цілі ≥ 0 через кому');
  process.exit(2);
}
const A4 = 440;
const IMPL = { createAttempt, match };
const DIR = 'test/fixtures/private/guitarset';
/** Перша тека чи файл зі списку, що існує (розпакований архів GuitarSet — з підтеками, як у guitarset-eval). */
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
const pct = (/** @type {number} */ a, /** @type {number} */ b) => (b ? `${((100 * a) / b).toFixed(1)} %` : '—');
const decode = async (/** @type {string} */ path) => {
  const { sampleRate, samples } = decodeWav(new Uint8Array(await readFile(path)));
  return { frames: trackPitch(samples, sampleRate), windowMs: (1000 * yinFrame(sampleRate).window) / sampleRate };
};

// (1) GuitarSet: кадри й початки — один раз на фрагмент, `match` знімка — на кожне `resyncRun`.
// Будь-яка помилка анотації зупиняє прогін і друкується разом з іншими (як loadAll у guitarset-eval).
const JAMS = await firstExisting([join(DIR, 'annotation'), DIR]);
const files = (await readdir(JAMS)).filter((f) => f.endsWith('_solo.jams')).sort();
const read = await Promise.all(files.map(async (f) => readJams(f, JSON.parse(await readFile(join(JAMS, f), 'utf8')))));
const errors = read.flatMap((r) => (r.ok ? [] : r.errors));
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
/** @type {Record<string, number>[][]} */
const counts = GRID.map(() => []);
const hashes = GRID.map(() => createHash('sha256'));
let done = 0;
for (const r of read) {
  if (!r.ok || halfOf(r.excerpt.player) !== values.half) continue;
  const x = r.excerpt;
  const { frames, windowMs } = await decode(await firstExisting([join(DIR, `${x.id}_mic.wav`), join(DIR, 'audio_mono-mic', `${x.id}_mic.wav`)]));
  const { expected, meta } = expectedFromExcerpt(x);
  const eventMs = groupEvents(x.notes).map((e) => 1000 * e.t);
  const onsets = onsetsFromFrames(frames, { a4: A4, ...LISTEN_TOLERANCES });
  GRID.forEach((k, g) => {
    const m = syncMetrics(expected, eventMs, onsets, windowMs, { ...LISTEN_TOLERANCES, resyncRun: k }, meta.map((c) => c.chord), IMPL);
    counts[g].push(criteriaCounts(m));
    hashes[g].update(JSON.stringify([x.id, onsets, m.attempt.statuses]));
  });
  if (++done % 30 === 0) console.error(`… ${done}`);
}
console.log(`GuitarSet solo, ${values.half}: ${done} фрагментів; знімок tools/proto/resync-v1/listening.js; LISTEN_TOLERANCES ${JSON.stringify(LISTEN_TOLERANCES)}`);
console.log('');
printCriteria(GRID.map((k, g) => ({ label: `${values.half}, resyncRun ${k}`, counts: counts[g] })));
console.log('');
GRID.forEach((k, g) => console.log(`Відбиток початків і станів подій (sha256), ${values.half}, resyncRun ${k}: ${hashes[g].digest('hex').slice(0, 16)}`));

// (2) Записи користувачки (ті самі, що tools/p4-records.mjs).
const RECORDS = [
  { wav: 'movchaty-intro.wav', tab: 'test/fixtures/private/movchaty-bars-1-4.json', bars: { fromBar: 1, toBar: 4 } },
  { wav: 'open-strings.wav', tab: 'test/fixtures/listen/open-strings.json', bars: {} },
  { wav: 'string1-frets.wav', tab: 'test/fixtures/listen/string1-frets.json', bars: {} },
];
console.log('');
console.log('| Запис | resyncRun | Подій | Початків нот | Точність | Пропуски | Зайві | На октаву | Знайдено «не зіграно» | Знайдено «не той лад» | Хибні тривоги |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|');
/** @type {string[]} */
const traces = [];
for (const r of RECORDS) {
  const expected = expectedSequence(JSON.parse(await readFile(r.tab, 'utf8')), r.bars);
  const { frames } = await decode(`test/fixtures/private/audio/${r.wav}`);
  for (const k of GRID) {
    const tol = { a4: A4, ...LISTEN_TOLERANCES, resyncRun: k };
    const onsets = onsetsFromFrames(frames, tol);
    const { summary: s, attempt } = runAttempt(expected, onsets, tol, IMPL);
    const mu = mutationSensitivity(expected, onsets, tol, { impl: IMPL });
    traces.push(`${r.wav}, resyncRun ${k}: ${createHash('sha256').update(JSON.stringify([onsets, attempt.statuses])).digest('hex').slice(0, 16)}`);
    console.log(`| ${r.wav} | ${k} | ${s.required} | ${onsets.length} | ${pct(s.hits, s.required)} | ${s.skipped} | ${s.extras} | ${s.octaveHits} | ${mu.missing.found}/${mu.targets} | ${mu.wrong.found}/${mu.targets} | ${mu.missing.collateral + mu.wrong.collateral} |`);
  }
}
console.log('');
for (const t of traces) console.log(`Відбиток початків і станів подій (sha256), ${t}`);
