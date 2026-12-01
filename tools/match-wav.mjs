// Режим «слухаю» на записі: таблиці docs/research/listening.md (M10, ADR-0025).
// Запуск: node tools/match-wav.mjs <файл.wav> <таб.json | таб.pdf> [такти, напр. 1-4] [--trace] [--hit-only]
// Без --trace друкує сітку допусків (зафіксовано до першого прогону) з точністю на чистому записі
// і часткою знайдених штучних помилок; з --trace — вердикт кожного початку ноти за LISTEN_TOLERANCES.
// --hit-only — штучна помилка прибирає лише початок, що влучив, без частин тієї самої ноти (перше визначення).
import { readFile } from 'node:fs/promises';
import { decodeWav } from './lib/wav.mjs';
import { trackPitch } from './lib/pitch-track.mjs';
import { mutationSensitivity, onsetsFromFrames, runAttempt } from './lib/listen-eval.mjs';
import { expectedSequence, LISTEN_TOLERANCES } from '../src/domain/listening.js';
import { midiToNoteName } from '../src/domain/pitch.js';

const args = process.argv.slice(2);
const trace = args.includes('--trace');
const hitOnly = args.includes('--hit-only');
const [wavFile, tabFile, bars = ''] = args.filter((a) => !a.startsWith('--'));
if (!wavFile || !tabFile) {
  console.error('Використання: node tools/match-wav.mjs <файл.wav> <таб.json | таб.pdf> [такти, напр. 1-4] [--trace]');
  process.exit(2);
}

async function loadTab(/** @type {string} */ file) {
  if (!file.endsWith('.pdf')) return JSON.parse(await readFile(file, 'utf8'));
  const { createPdfTabParser } = await import('../src/adapters/pdf-tab-parser.js');
  const result = await createPdfTabParser().parse(new Uint8Array(await readFile(file)));
  if (result.kind !== 'tab') throw new Error(`не таб: ${result.kind}`);
  return result.tab;
}

const [fromBar, toBar] = bars ? bars.split('-').map(Number) : [undefined, undefined];
const expected = expectedSequence(await loadTab(tabFile), { fromBar, toBar: toBar ?? fromBar });
const { sampleRate, samples } = decodeWav(new Uint8Array(await readFile(wavFile)));
const frames = trackPitch(samples, sampleRate);
const A4 = 440;
const pct = (/** @type {number | null} */ x) => (x === null ? '—' : `${(100 * x).toFixed(1)} %`);
const name = (/** @type {number} */ midi) => midiToNoteName(midi);

console.log(`${wavFile}: ${(samples.length / sampleRate).toFixed(1)} с; таб: такти ${bars || 'усі'}, обов'язкових подій ${expected.filter((e) => e.required.length).length}, поліфонічних ${expected.filter((e) => e.polyphonic).length}`);
console.log('');

if (trace) {
  const tol = { a4: A4, ...LISTEN_TOLERANCES };
  const onsets = onsetsFromFrames(frames, tol);
  const { verdicts, summary } = runAttempt(expected, onsets, tol);
  console.log(`LISTEN_TOLERANCES: ${JSON.stringify(LISTEN_TOLERANCES)}`);
  console.log('');
  console.log('| Час, с | Нота | Вердикт | Подія (такт.подія: очікувано) |');
  console.log('|---|---|---|---|');
  verdicts.forEach((v, k) => {
    const e = 'event' in v ? expected[v.event] : null;
    const what = e ? `${e.bar}.${e.event}: ${[...e.required, ...e.optional].map(name).join('+')}` : 'bar' in v ? `такт ${v.bar}` : '';
    const label = v.kind === 'hit' ? `hit${v.octave ? ' (октава)' : ''}${v.skipped.length ? `, пропущено ${v.skipped.map((i) => `${expected[i].bar}.${expected[i].event}`).join(', ')}` : ''}` : v.kind;
    console.log(`| ${(onsets[k].t / 1000).toFixed(2)} | ${name(onsets[k].midi)} | ${label} | ${what} |`);
  });
  console.log('');
  console.log(`Точність ${pct(summary.accuracy)}; влучань ${summary.hits}/${summary.required} (на октаву ${summary.octaveHits}); пропусків ${summary.skipped}, зайвих ${summary.extras}; пройдено: ${summary.completed ? 'так' : 'ні'}; проблемні такти: ${summary.problemBars.map((b) => `${b.bar} (${b.mistakes})`).join(', ') || '—'}`);
  process.exit(0);
}

// Сітку зафіксовано до першого прогону (план M10): центи × кадри × вікно наперед × октава × ноти, що звучать.
// Другий прогін (research/listening.md, розділ 3): октави 0–2 замість так/ні і вікно до 4 — після трасування першого.
const GRID = { centsTolerance: [35, 50], minFrames: [2, 3, 5], lookahead: [1, 2, 3, 4], octaves: [0, 1, 2], ringEvents: [1, 2] };
console.log('| Центи | Кадрів | Наперед | Октав | Звучать | Точність | Пропуски | Зайві | На октаву | Пройдено | Знайдено «не зіграно» | Знайдено «не той лад» | Хибні тривоги |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const centsTolerance of GRID.centsTolerance)
  for (const minFrames of GRID.minFrames)
    for (const lookahead of GRID.lookahead)
      for (const octaves of GRID.octaves)
        for (const ringEvents of GRID.ringEvents) {
          const tol = { ...LISTEN_TOLERANCES, a4: A4, centsTolerance, minFrames, lookahead, octaves, ringEvents };
          const onsets = onsetsFromFrames(frames, tol);
          const { summary: s } = runAttempt(expected, onsets, tol);
          const m = mutationSensitivity(expected, onsets, tol, { fragments: !hitOnly });
          const found = (/** @type {{ found: number }} */ x) => `${x.found}/${m.targets}`;
          const isApp = Object.entries({ centsTolerance, minFrames, lookahead, octaves, ringEvents }).every(([k, v]) => LISTEN_TOLERANCES[/** @type {keyof typeof LISTEN_TOLERANCES} */ (k)] === v);
          const b = (/** @type {string} */ x) => (isApp ? `**${x}**` : x);
          console.log(`| ${[`±${centsTolerance}`, minFrames, lookahead, octaves, ringEvents].map(String).map(b).join(' | ')} | ${b(pct(s.accuracy))} | ${s.skipped} | ${s.extras} | ${s.octaveHits} | ${s.completed ? 'так' : 'ні'} | ${found(m.missing)} | ${found(m.wrong)} | ${m.missing.collateral + m.wrong.collateral} |`);
        }
