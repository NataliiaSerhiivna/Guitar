// Синтетичні звукові сигнали для тестів YIN (test/domain/yin.test.js) і синтетичного WAV для e2e тюнера
// (tools/make-tuner-wav.mjs). Детерміновані: шум і щипок беруть випадковість із генератора з зерном.

/**
 * Генератор псевдовипадкових чисел 0…1 з зерном (mulberry32): той самий `seed` — та сама послідовність.
 * @param {number} seed
 */
export function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * @param {number} hz
 * @param {number} sampleRate
 * @param {number} length відліків
 * @param {number} amplitude
 */
export function sine(hz, sampleRate, length, amplitude) {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) out[i] = amplitude * Math.sin((2 * Math.PI * hz * i) / sampleRate);
  return out;
}

/**
 * Пилка: усі обертони з амплітудою 1/k (сума до частоти Найквіста, без аліасингу).
 * @param {number} hz
 * @param {number} sampleRate
 * @param {number} length
 * @param {number} amplitude
 */
export function sawtooth(hz, sampleRate, length, amplitude) {
  const out = new Float32Array(length);
  const harmonics = Math.floor(sampleRate / 2 / hz);
  for (let k = 1; k <= harmonics; k += 1) {
    const w = (2 * Math.PI * hz * k) / sampleRate;
    for (let i = 0; i < length; i += 1) out[i] += ((amplitude * 2) / Math.PI) * (Math.sin(w * i) / k);
  }
  return out;
}

/**
 * Щипок струни (Karplus-Strong): лінія затримки з шумом і усередненням сусідніх відліків.
 * Усереднення додає пів відліку затримки, тож довжина лінії — `sampleRate / hz − 0.5`, округлено.
 * @param {number} hz
 * @param {number} sampleRate
 * @param {number} length
 * @param {number} amplitude
 * @param {number} seed
 */
export function pluck(hz, sampleRate, length, amplitude, seed) {
  const random = seededRandom(seed);
  const period = Math.max(2, Math.round(sampleRate / hz - 0.5));
  const line = Float32Array.from({ length: period }, () => amplitude * (2 * random() - 1));
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    const j = i % period;
    out[i] = line[j];
    line[j] = 0.996 * 0.5 * (line[j] + line[(j + 1) % period]);
  }
  return out;
}

/**
 * Білий шум.
 * @param {number} length
 * @param {number} amplitude
 * @param {number} seed
 */
export function noise(length, amplitude, seed) {
  const random = seededRandom(seed);
  return Float32Array.from({ length }, () => amplitude * (2 * random() - 1));
}
