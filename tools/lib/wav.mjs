// WAV PCM 16 біт ↔ відліки −1…1. Без залежностей: для tools/pitch-wav.mjs (WAV у Node) і синтетичного
// WAV фейкового мікрофона Chrome у e2e/tuner.spec.js (Chrome приймає саме PCM 16 біт).

/**
 * Читає WAV PCM 16 біт (будь-яка кількість каналів — береться перший).
 * @param {Uint8Array} bytes
 * @returns {{ sampleRate: number, samples: Float32Array }}
 */
export function decodeWav(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (/** @type {number} */ at) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('Не WAV: немає заголовка RIFF/WAVE');
  /** @type {{ channels: number, sampleRate: number, bits: number, format: number } | null} */
  let fmt = null;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const id = tag(offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === 'fmt ') {
      fmt = {
        format: view.getUint16(body, true),
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        bits: view.getUint16(body + 14, true),
      };
    } else if (id === 'data') {
      if (!fmt) throw new Error('WAV: блок data перед fmt');
      if (fmt.format !== 1 || fmt.bits !== 16) throw new Error(`WAV: підтримується лише PCM 16 біт (format ${fmt.format}, ${fmt.bits} біт)`);
      const frameBytes = 2 * fmt.channels;
      const frames = Math.floor(Math.min(size, bytes.length - body) / frameBytes);
      const samples = new Float32Array(frames);
      for (let i = 0; i < frames; i += 1) samples[i] = view.getInt16(body + i * frameBytes, true) / 32768;
      return { sampleRate: fmt.sampleRate, samples };
    }
    offset = body + size + (size % 2);
  }
  throw new Error('WAV: немає блоку data');
}

/**
 * Моно WAV PCM 16 біт.
 * @param {Float32Array} samples −1…1 (більше — обрізається)
 * @param {number} sampleRate
 * @returns {Uint8Array}
 */
export function encodeWav(samples, sampleRate) {
  const bytes = new Uint8Array(44 + 2 * samples.length);
  const view = new DataView(bytes.buffer);
  const text = (/** @type {number} */ at, /** @type {string} */ s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + 2 * samples.length, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // моно
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, 2 * sampleRate, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, 2 * samples.length, true);
  for (let i = 0; i < samples.length; i += 1) {
    view.setInt16(44 + 2 * i, Math.round(32767 * Math.max(-1, Math.min(1, samples[i]))), true);
  }
  return bytes;
}
