// YIN (M8, ADR-0005, ADR-0021): у Node на синтетичних сигналах — синусоїди, сигнали з обертонами, тиша, шум.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectPitch, yinFrame, yinWindowSize, YIN_DEFAULTS } from '../../src/domain/yin.js';
import { hzToMidi, midiToHz, noteNameToMidi } from '../../src/domain/pitch.js';
import { sine, sawtooth, pluck, noise } from '../../tools/lib/signals.mjs';

const WINDOW = 2048;
/** Допуск для чистих сигналів, центів. Тюнер вважає «налаштовано» ±5, тож детектор має бути точнішим. */
const MAX_CENTS = 2;
const NOTES = ['D2', 'Eb2', 'E2', 'A2', 'D3', 'G3', 'B3', 'E4', 'A4', 'E5', 'E6', 'F#6'];

/** @param {number} detected @param {number} expected */
const centsBetween = (detected, expected) => 1200 * Math.log2(detected / expected);

for (const sampleRate of [44100, 48000]) {
  for (const name of NOTES) {
    const hz = midiToHz(noteNameToMidi(name));
    test(`YIN: синусоїда ${name} (${hz.toFixed(1)} Гц) при ${sampleRate} Гц — у межах ${MAX_CENTS} центів`, () => {
      const result = detectPitch(sine(hz, sampleRate, WINDOW, 0.5), sampleRate);
      assert.ok(result, 'нота не розпізнана');
      assert.ok(Math.abs(centsBetween(result.hz, hz)) < MAX_CENTS, `${result.hz} Гц`);
      assert.ok(result.confidence > 0.95, `впевненість ${result.confidence}`);
    });
  }
}

// Пилка: основна частота має всі обертони, сильний 2-й — типова причина помилки на октаву вгору.
for (const name of ['E2', 'A2', 'D3', 'G3', 'B3', 'E4']) {
  const hz = midiToHz(noteNameToMidi(name));
  test(`YIN: пилка ${name} — основна частота, а не обертон`, () => {
    const result = detectPitch(sawtooth(hz, 48000, WINDOW, 0.5), 48000);
    assert.ok(result);
    assert.ok(Math.abs(centsBetween(result.hz, hz)) < MAX_CENTS, `${result.hz} Гц`);
  });
}

// Щипок струни (Karplus-Strong): ближче до гітари — обертони, загасання, неточне налаштування.
for (const name of ['D2', 'E2', 'A2', 'D3', 'G3', 'B3', 'E4']) {
  const hz = midiToHz(noteNameToMidi(name));
  test(`YIN: щипок струни ${name} — та сама нота (до 10 центів: період KS цілий)`, () => {
    const samples = pluck(hz, 48000, 48000 / 2, 0.8, 7);
    // Пропускаємо атаку (перші 100 мс), як і застосунок отримує вже стале звучання.
    const result = detectPitch(samples.subarray(4800, 4800 + WINDOW), 48000);
    assert.ok(result);
    assert.equal(Math.round(hzToMidi(result.hz)), noteNameToMidi(name), `${result.hz} Гц`);
  });
}

test('YIN: rms — рівень вікна (синусоїда амплітуди a → a/√2), для trackOnset і тюнера (П4)', () => {
  for (const a of [0.5, 0.05]) {
    const result = detectPitch(sine(220, 48000, WINDOW, a), 48000);
    assert.ok(result);
    assert.ok(Math.abs(result.rms - a / Math.SQRT2) < 0.01 * a, `${result.rms}`);
  }
});

test('YIN: тиша — null', () => {
  assert.equal(detectPitch(new Float32Array(WINDOW), 48000), null);
});

test('YIN: дуже тихий звук (нижче minRms) — null', () => {
  assert.equal(detectPitch(sine(220, 48000, WINDOW, 0.005), 48000), null);
});

test('YIN: білий шум — null (немає періоду)', () => {
  for (const seed of [1, 2, 3, 4, 5]) assert.equal(detectPitch(noise(WINDOW, 0.5, seed), 48000), null, `seed ${seed}`);
});

test('YIN: звук нижче minHz — null (за замовчуванням 60 Гц)', () => {
  assert.equal(detectPitch(sine(40, 48000, 4096, 0.5), 48000), null);
});

test('YIN: звук вище maxHz — не вигадує ноту в діапазоні', () => {
  const result = detectPitch(sine(3000, 48000, WINDOW, 0.5), 48000);
  assert.ok(result === null || result.hz > YIN_DEFAULTS.maxHz / 2, JSON.stringify(result));
});

test('кадр YIN: вікно — степінь двійки з двома періодами minHz, крок — половина (≈ 21 мс)', () => {
  assert.deepEqual(yinFrame(44100), { window: 2048, hop: 1024 });
  assert.deepEqual(yinFrame(48000), { window: 2048, hop: 1024 });
  assert.deepEqual(yinFrame(96000), { window: 4096, hop: 2048 });
  assert.deepEqual(yinFrame(192000), { window: 8192, hop: 4096 });
  for (const rate of [22050, 44100, 48000, 88200, 96000, 192000]) {
    const { window, hop } = yinFrame(rate);
    assert.ok(window >= yinWindowSize(rate), `${rate}`);
    assert.ok((1000 * hop) / rate <= 25, `${rate}: крок ${(1000 * hop) / rate} мс`);
  }
});

// Звукові карти на 88,2 / 96 / 192 кГц: з вікном 2048 нижче 94 Гц (при 96 кГц) нічого не чути.
for (const sampleRate of [88200, 96000, 192000]) {
  const { window } = yinFrame(sampleRate);
  for (const name of ['D2', 'E2', 'A2', 'E4', 'F#6']) {
    const hz = midiToHz(noteNameToMidi(name));
    test(`YIN: ${name} при ${sampleRate} Гц з вікном yinFrame (${window}) — розпізнано`, () => {
      const result = detectPitch(sine(hz, sampleRate, window, 0.5), sampleRate);
      assert.ok(result, 'нота не розпізнана');
      assert.ok(Math.abs(centsBetween(result.hz, hz)) < MAX_CENTS, `${result.hz} Гц`);
    });
  }
  test(`YIN: щипок D2 при ${sampleRate} Гц — D2`, () => {
    const samples = pluck(midiToHz(noteNameToMidi('D2')), sampleRate, sampleRate / 2, 0.8, 7);
    const start = Math.round(sampleRate / 10);
    const result = detectPitch(samples.subarray(start, start + window), sampleRate);
    assert.ok(result);
    assert.equal(Math.round(hzToMidi(result.hz)), noteNameToMidi('D2'), `${result.hz} Гц`);
  });
}

test('YIN: вікно 2048 при 96 кГц не бачить D2 і E2 — тому вікно залежить від частоти', () => {
  for (const name of ['D2', 'E2']) {
    assert.equal(detectPitch(sine(midiToHz(noteNameToMidi(name)), 96000, 2048, 0.5), 96000), null, name);
  }
});

test('YIN: розстроєна на 20 центів струна — відхилення видно', () => {
  const hz = midiToHz(noteNameToMidi('A2') + 0.2);
  const result = detectPitch(sine(hz, 48000, WINDOW, 0.5), 48000);
  assert.ok(result);
  assert.ok(Math.abs(100 * (hzToMidi(result.hz) - noteNameToMidi('A2')) - 20) < MAX_CENTS);
});
