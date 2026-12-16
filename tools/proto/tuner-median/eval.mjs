// Відкинутий варіант тюнера П4: згортання октави + медіана останніх `medianFrames` кадрів (знімок tuner.js поруч).
// Таблиці research/guitarset.md, розділ 6д («Відкинутий варіант: медіана в тюнері»), ADR-0031.
// Запуск: node tools/proto/tuner-median/eval.mjs [--half tune|check] [--median 3,5,7] (за замовчуванням tune і 3,5,7)
// Друкує: (1) open-strings.wav — частка показів з іншою струною і розкид центів; (2) GuitarSet solo вибраної
// половини — показ проти pitch_contour на кадрах, де звучить одна струна (той самий відбір, що в guitarset-eval tuner).
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { G_STRING, OCTAVE_CENTS, centsAgainstContour, centsStats, halfOf, readJams } from '../../lib/guitarset.mjs';
import { decodeWav } from '../../lib/wav.mjs';
import { trackPitch } from '../../lib/pitch-track.mjs';
import { yinFrame } from '../../../src/domain/yin.js';
import { TUNER_SMOOTHING, TUNINGS, createTunerState, tunerStep } from './tuner.js';

const { values } = parseArgs({ options: { half: { type: 'string', default: 'tune' }, median: { type: 'string', default: '3,5,7' } } });
const GRID = values.median.split(',').map(Number);
const A4 = 440;
const pct = (/** @type {number} */ a, /** @type {number} */ b) => (b ? `${((100 * a) / b).toFixed(1)} %` : '—');

/** @param {ReturnType<typeof trackPitch>} frames @param {number} medianFrames */
function shown(frames, medianFrames) {
  let state = createTunerState();
  return frames.map((f) => {
    if (!f.pitch) return { t: f.t, pitch: null, string: 0, cents: 0 };
    const step = tunerStep(state, { hz: f.pitch.hz, t: f.t, rms: f.pitch.rms }, TUNINGS.standard, A4, { ...TUNER_SMOOTHING, medianFrames });
    state = step.state;
    return { t: f.t, pitch: { hz: step.reading.hz }, string: step.reading.string, cents: step.reading.cents };
  });
}

const decode = async (/** @type {string} */ path) => {
  const { sampleRate, samples } = decodeWav(new Uint8Array(await readFile(path)));
  return { frames: trackPitch(samples, sampleRate), windowMs: (1000 * yinFrame(sampleRate).window) / sampleRate };
};

const { windows } = JSON.parse(await readFile('docs/research/data/open-strings-windows.json', 'utf8'));
const open = await decode('test/fixtures/private/audio/open-strings.wav');
const q = (/** @type {number[]} */ xs, /** @type {number} */ p) => xs[Math.min(xs.length - 1, Math.floor(p * xs.length))];
console.log(`Знімок tunerStep з медіаною; TUNER_SMOOTHING ${JSON.stringify(TUNER_SMOOTHING)}; A4 = ${A4}`);
console.log('');
console.log('| medianFrames | open-strings: з іншою струною | Розкид центів G (90-й − 10-й) | Розкид центів D | Розкид центів E2 |');
console.log('|---|---|---|---|---|');
for (const m of GRID) {
  const rs = shown(open.frames, m).filter((r) => r.pitch);
  let total = 0;
  let wrong = 0;
  /** @type {Record<number, string>} */
  const spread = {};
  for (const w of windows) {
    const inW = rs.filter((x) => x.t >= 1000 * w.from && x.t < 1000 * w.to);
    const right = inW.filter((x) => x.string === w.string).map((x) => x.cents).sort((a, b) => a - b);
    total += inW.length;
    wrong += inW.length - right.length;
    spread[w.string] = right.length ? (q(right, 0.9) - q(right, 0.1)).toFixed(1) : '—';
  }
  console.log(`| ${m} | ${wrong}/${total} (${pct(wrong, total)}) | ${spread[3]} | ${spread[4]} | ${spread[6]} |`);
}

const dir = 'test/fixtures/private/guitarset';
const folder = (await readdir(dir)).includes('annotation') ? join(dir, 'annotation') : dir;
const files = (await readdir(folder)).filter((f) => f.endsWith('_solo.jams')).sort();
/** @type {{ string: number, cents: number }[][]} */
const byGrid = GRID.map(() => []);
for (const f of files) {
  const r = readJams(f, JSON.parse(await readFile(join(folder, f), 'utf8')));
  if (!r.ok || halfOf(r.excerpt.player) !== values.half) continue;
  const wav = (await readdir(dir)).includes('audio_mono-mic') ? join(dir, 'audio_mono-mic', `${r.excerpt.id}_mic.wav`) : join(dir, `${r.excerpt.id}_mic.wav`);
  const { frames, windowMs } = await decode(wav);
  GRID.forEach((m, g) => byGrid[g].push(...centsAgainstContour(shown(frames, m), r.excerpt.contours, windowMs)));
}
console.log('');
console.log(`| Половина, medianFrames | Струна | Кадрів | Медіана |центів| | 90-й перцентиль |центів| | На октаву | Інша помилка (> ${OCTAVE_CENTS} центів) |`);
console.log('|---|---|---|---|---|---|---|');
GRID.forEach((m, g) => {
  for (const s of [G_STRING, 0]) {
    const c = centsStats(byGrid[g].filter((x) => s === 0 || x.string === s).map((x) => x.cents));
    console.log(`| ${values.half}, ${m} | ${s === 0 ? 'усі' : `${s} (G)`} | ${c.frames.toLocaleString('uk-UA')} | ${c.median.toFixed(1)} | ${c.p90.toFixed(1)} | ${pct(c.octave, c.frames)} | ${pct(c.other, c.frames)} |`);
  }
});
