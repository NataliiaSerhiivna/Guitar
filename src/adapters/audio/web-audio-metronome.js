// Адаптери метронома (src/ports/metronome.js, ADR-0007): годинник і кліки на AudioContext, будильник на setInterval.
// Клік — коротка синусоїда з різким згасанням; сильна доля вища. Кліки одного запуску йдуть через спільний
// GainNode: `silence` від'єднує його, і вже заплановані наперед кліки не прозвучать після вимкнення.
// Перевіряються в Chrome (e2e/metronome.spec.js); логіка планування — у Node (test/app/metronome.test.js).

/** Частоти кліку, Гц, і тривалість, с. */
const CLICK = Object.freeze({ accentHz: 1760, beatHz: 1320, durationS: 0.03, gain: 0.5 });

/**
 * @param {AudioContext} [context] спільний контекст (тест може передати свій)
 * @returns {import('../../ports/metronome.js').AudioClock}
 */
export function createWebAudioClock(context) {
  /** @type {AudioContext | null} */
  let ctx = context ?? null;
  /** @type {GainNode | null} */
  let bus = null;
  const audio = () => (ctx ??= new AudioContext());
  const output = () => {
    if (!bus) {
      bus = new GainNode(audio(), { gain: 1 });
      bus.connect(audio().destination);
    }
    return bus;
  };
  return {
    currentTime: () => audio().currentTime,
    async resume() {
      await audio().resume();
    },
    click(time, accent) {
      const c = audio();
      const osc = new OscillatorNode(c, { frequency: accent ? CLICK.accentHz : CLICK.beatHz });
      const env = new GainNode(c, { gain: 0 });
      env.gain.setValueAtTime(CLICK.gain, time);
      env.gain.exponentialRampToValueAtTime(0.001, time + CLICK.durationS);
      osc.connect(env).connect(output());
      osc.start(time);
      osc.stop(time + CLICK.durationS);
    },
    silence() {
      bus?.disconnect();
      bus = null;
    },
  };
}

/** @returns {import('../../ports/metronome.js').Waker} */
export const createIntervalWaker = () => ({
  every(ms, fn) {
    const id = setInterval(fn, ms);
    return () => clearInterval(id);
  },
});
