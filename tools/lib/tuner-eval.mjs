// Покази тюнера на кадрах запису (П4, research/guitarset.md, розділ 6): так, як їх рахує застосунок.
// Використовують tools/p4-records.mjs і tools/guitarset-eval.mjs (команда `tuner`).
// Домен до П4 (`tools/run-at-commit.mjs abf0b3e …`) пам'яті між кадрами не має: тоді кожен кадр окремо (`tunerReading`),
// як працював застосунок до П4. Тому домен імпортується як модуль, а наявність `tunerStep` перевіряється.
import * as tuner from '../../src/domain/tuner.js';

/** @type {any} */
const domain = tuner;

/** Чи має домен пам'ять між кадрами тюнера (`tunerStep`, після П4). */
export const hasTunerStep = typeof domain.tunerStep === 'function';

/**
 * Показ тюнера на кожен кадр з висотою.
 * @param {{ t: number, pitch: { hz: number, rms?: number } | null }[]} frames кадри `trackPitch`
 * @param {readonly string[]} tuning
 * @param {number} a4
 * @returns {{ t: number, hz: number, string: number, cents: number }[]}
 */
export function tunerReadings(frames, tuning, a4) {
  let state = hasTunerStep ? domain.createTunerState() : null;
  /** @type {{ t: number, hz: number, string: number, cents: number }[]} */
  const out = [];
  for (const f of frames) {
    if (!f.pitch) continue;
    if (!hasTunerStep) {
      const r = tuner.tunerReading(f.pitch.hz, tuning, a4);
      out.push({ t: f.t, hz: f.pitch.hz, string: r.string, cents: r.cents });
      continue;
    }
    const step = domain.tunerStep(state, { hz: f.pitch.hz, t: f.t, rms: f.pitch.rms }, tuning, a4);
    state = step.state;
    out.push({ t: f.t, hz: step.reading.hz, string: step.reading.string, cents: step.reading.cents });
  }
  return out;
}
