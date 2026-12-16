// AudioWorklet розпізнавання висоти (ADR-0005): тонка обгортка над доменним YIN, працює в аудіопотоці.
// Накопичує відліки мікрофона у вікно і кожні `hop` відліків запускає detectPitch; у головний потік
// надсилає лише розпізнані висоти (тиша й шум — нічого).
//
// Завантажується через `?worker&url` (web-audio-pitch-stream.js): Vite збирає цей файл разом з імпортом
// домену в один скрипт. Через `new URL(…, import.meta.url)` у production-збірці імпорт лишився б
// нерозв'язаним (перевірено прототипом tools/proto/worklet-spike, ADR-0021).
import { detectPitch, yinFrame } from '../../domain/yin.js';

class PitchDetector extends AudioWorkletProcessor {
  constructor() {
    super();
    // Вікно залежить від частоти дискретизації пристрою (48 кГц → 2048, 96 кГц → 4096; ADR-0021).
    const { window, hop } = yinFrame(sampleRate);
    this.size = window;
    this.hop = hop;
    /** Кільцевий буфер останніх `size` відліків і вікно в правильному порядку для YIN. */
    this.ring = new Float32Array(window);
    this.window = new Float32Array(window);
    this.written = 0;
    this.sinceLast = 0;
  }

  /** @param {Float32Array[][]} inputs */
  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    for (let i = 0; i < channel.length; i += 1) {
      this.ring[this.written % this.size] = channel[i];
      this.written += 1;
    }
    this.sinceLast += channel.length;
    if (this.written >= this.size && this.sinceLast >= this.hop) {
      this.sinceLast = 0;
      const start = this.written % this.size;
      this.window.set(this.ring.subarray(start));
      this.window.set(this.ring.subarray(0, start), this.size - start);
      const pitch = detectPitch(this.window, sampleRate);
      // Час кінця вікна в мс на годиннику аудіоконтексту.
      if (pitch) this.port.postMessage({ hz: pitch.hz, confidence: pitch.confidence, rms: pitch.rms, t: currentTime * 1000 });
    }
    return true;
  }
}

registerProcessor('pitch-detector', PitchDetector);
