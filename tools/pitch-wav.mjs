// Розпізнає ноти в WAV тим самим YIN і кадрами, що й застосунок (src/domain/yin.js, yinFrame), і друкує
// таблицю для docs/research/pitch.md. Запуск: node tools/pitch-wav.mjs <файл.wav> [A4] [поріг YIN]
// Поріг за замовчуванням — YIN_DEFAULTS.threshold (як у застосунку); інший — лише для порівняння в дослідженні.
import { readFile } from 'node:fs/promises';
import { decodeWav } from './lib/wav.mjs';
import { segmentNotes, trackPitch } from './lib/pitch-track.mjs';

const [file, a4 = '440', threshold] = process.argv.slice(2);
if (!file) {
  console.error('Використання: node tools/pitch-wav.mjs <файл.wav> [A4] [поріг YIN]');
  process.exit(2);
}
const { sampleRate, samples } = decodeWav(new Uint8Array(await readFile(file)));
const frames = trackPitch(samples, sampleRate, threshold === undefined ? {} : { threshold: Number(threshold) });
const voiced = frames.filter((f) => f.pitch).length;
const notes = segmentNotes(frames, { a4: Number(a4) });

console.log(`поріг YIN ${threshold ?? 'за замовчуванням'}; ${(samples.length / sampleRate).toFixed(1)} с, ${sampleRate} Гц; кадрів ${frames.length}, з висотою ${voiced}; нот (≥ 5 кадрів підряд) ${notes.length}`);
console.log('');
console.log('| # | Початок, с | Тривалість, с | Нота | Відхилення, центи (медіана) | Впевненість (медіана) |');
console.log('|---|---|---|---|---|---|');
notes.forEach((n, i) => {
  const cents = `${n.cents >= 0 ? '+' : '−'}${Math.abs(n.cents).toFixed(1)}`;
  console.log(`| ${i + 1} | ${(n.startMs / 1000).toFixed(2)} | ${((n.endMs - n.startMs) / 1000).toFixed(2)} | ${n.note} | ${cents} | ${n.confidence.toFixed(3)} |`);
});
