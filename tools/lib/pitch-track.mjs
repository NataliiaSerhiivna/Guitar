// Розпізнавання висоти в записі тими самими кадрами, що й AudioWorklet (yinFrame), і групування кадрів у ноти.
// Використовують tools/pitch-wav.mjs (таблиці docs/research/pitch.md), tools/match-wav.mjs
// і прототип tools/proto/listen-v1/match-wav.mjs.
import { detectPitch, yinFrame } from '../../src/domain/yin.js';
import { hzToMidi, midiToNoteName } from '../../src/domain/pitch.js';

/**
 * Кадри запису: час кінця вікна (мс) і розпізнана висота або `null`.
 * @param {Float32Array} samples
 * @param {number} sampleRate
 * @param {Parameters<typeof detectPitch>[2]} [options] параметри YIN (за замовчуванням — як у застосунку)
 */
export function trackPitch(samples, sampleRate, options = {}) {
  /** @type {{ t: number, pitch: { hz: number, confidence: number } | null }[]} */
  const frames = [];
  const { window, hop } = yinFrame(sampleRate);
  for (let end = window; end <= samples.length; end += hop) {
    frames.push({ t: (1000 * end) / sampleRate, pitch: detectPitch(samples.subarray(end - window, end), sampleRate, options) });
  }
  return frames;
}

/** @param {number[]} xs */
const median = (xs) => {
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

/**
 * Ноти: підряд кадри з тією самою найближчою нотою, щонайменше `minFrames` (коротші — шум або атака).
 * Кадр без висоти або з іншою нотою завершує ноту.
 * @param {ReturnType<typeof trackPitch>} frames
 * @param {{ a4?: number, minFrames?: number }} [options]
 * @returns {{ note: string, midi: number, startMs: number, endMs: number, frames: number, cents: number, confidence: number }[]}
 */
export function segmentNotes(frames, { a4 = 440, minFrames = 5 } = {}) {
  /** @type {ReturnType<typeof segmentNotes>} */
  const notes = [];
  /** @type {{ midi: number, start: number, end: number, cents: number[], conf: number[] } | null} */
  let run = null;
  const flush = () => {
    if (run && run.cents.length >= minFrames) {
      notes.push({
        note: midiToNoteName(run.midi),
        midi: run.midi,
        startMs: run.start,
        endMs: run.end,
        frames: run.cents.length,
        cents: median(run.cents),
        confidence: median(run.conf),
      });
    }
    run = null;
  };
  for (const { t, pitch } of frames) {
    if (!pitch) {
      flush();
      continue;
    }
    const exact = hzToMidi(pitch.hz, a4);
    const midi = Math.round(exact);
    if (!run || run.midi !== midi) {
      flush();
      run = { midi, start: t, end: t, cents: [], conf: [] };
    }
    run.end = t;
    run.cents.push(100 * (exact - midi));
    run.conf.push(pitch.confidence);
  }
  flush();
  return notes;
}
