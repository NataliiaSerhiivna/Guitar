/* global AudioWorkletProcessor, registerProcessor */
import { answer } from './lib/answer.js';
class Spike extends AudioWorkletProcessor {
  constructor() { super(); this.port.postMessage({ answer: answer(21) }); }
  process() { return true; }
}
registerProcessor('spike', Spike);
