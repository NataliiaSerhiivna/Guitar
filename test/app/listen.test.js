// Сервіс Listen (M10, ADR-0025) з адаптерами в пам'яті і фейковим мікрофоном: тест «грає» висоти кадрами.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStores } from '../../src/adapters/memory/memory-stores.js';
import { createListen } from '../../src/app/listen.js';
import { createManageSettings } from '../../src/app/manage-settings.js';
import { LISTEN_TOLERANCES } from '../../src/domain/listening.js';
import { midiToHz, noteNameToMidi } from '../../src/domain/pitch.js';

/** @typedef {import('../../src/ports/pitch-stream.js').PitchEvent} PitchEvent */

// E4 F4 G4 у такті 1, A4 у такті 2 (1-ша струна).
const TAB = /** @type {import('../../src/domain/tab-schema.js').Tab} */ ({
  id: 't',
  schemaVersion: 1,
  sourceHash: 't',
  tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'],
  bars: [
    { index: 1, events: [0, 1, 3].map((fret, index) => ({ index, notes: [{ string: 1, fret, techniques: [] }] })) },
    { index: 2, events: [{ index: 0, notes: [{ string: 1, fret: 5, techniques: [] }] }] },
  ],
});

/** Фейковий мікрофон: кілька підписок, лічильник активних, `play` шле кадри останній. */
function fakeMic() {
  /** @type {Set<(e: PitchEvent) => void>} */
  const active = new Set();
  /** @type {((e: PitchEvent) => void)[]} */
  const all = [];
  let t = 0;
  return {
    active,
    all,
    stream: {
      /** @param {(e: PitchEvent) => void} onPitch */
      async start(onPitch) {
        await new Promise((r) => setTimeout(r, 5));
        active.add(onPitch);
        all.push(onPitch);
        return { stop: async () => void active.delete(onPitch) };
      },
    },
    /** Зіграти ноту: minFrames кадрів поспіль, потім тиша (пропуск кадрів). @param {string} name @param {number} [a4] @param {(e: PitchEvent) => void} [to] */
    play(name, a4 = 440, to = all.at(-1)) {
      for (let i = 0; i < LISTEN_TOLERANCES.minFrames; i += 1) to?.({ hz: midiToHz(noteNameToMidi(name), a4), confidence: 0.99, t: (t += 21) });
      t += 200;
    },
  };
}

function setup() {
  const { settings } = createMemoryStores();
  const mic = fakeMic();
  return { mic, settings, listen: createListen({ pitchStream: mic.stream, settings: settings.reader }) };
}

test('Listen: фрагмент зіграно — курсор іде за нотами, останнє оновлення — пройдено, 100 %', async () => {
  const { mic, listen } = setup();
  /** @type {import('../../src/app/listen.js').ListenProgress[]} */
  const progress = [];
  const session = await listen.start(TAB, {}, (p) => progress.push(p));
  for (const n of ['E4', 'F4', 'G4', 'A4']) mic.play(n);
  assert.deepEqual(progress.map((p) => p.attempt.cursor), [1, 2, 3, 4]);
  assert.equal(progress.at(-1)?.finished, true);
  assert.equal((await session.stop()).accuracy, 1);
});

test('Listen (П4, ADR-0030): правило продовження в «слухаю» не діє — згасання E4, де детектор чує E5, другий початок, як до П4', async () => {
  const { mic, listen } = setup();
  /** @type {import('../../src/app/listen.js').ListenProgress[]} */
  const progress = [];
  await listen.start(TAB, {}, (p) => progress.push(p));
  const emit = mic.all.at(-1);
  const frame = (/** @type {string} */ name, /** @type {number} */ db, /** @type {number} */ t) =>
    emit?.({ hz: midiToHz(noteNameToMidi(name)), confidence: 0.99, rms: 10 ** (db / 20), t });
  [['E4', -6], ['E4', -10], ['E4', -18], ['E4', -26], ['E5', -27], ['E5', -27], ['E5', -28], ['E5', -28]].forEach(([n, db], i) =>
    frame(/** @type {string} */ (n), /** @type {number} */ (db), 21 * i));
  // Правило відхилено для «слухаю» за `check` (ADR-0030): E5 — окремий початок, `match` зараховує його як «ще звучить».
  // Тюнер те саме згасання згортає (test/app/tuner.test.js).
  assert.deepEqual(progress.map((p) => p.verdict.kind), ['hit', 'ringing']);
});

test('Listen: фрагмент — лише виділені такти', async () => {
  const { mic, listen } = setup();
  /** @type {import('../../src/app/listen.js').ListenProgress[]} */
  const progress = [];
  const session = await listen.start(TAB, { fromBar: 2, toBar: 2 }, (p) => progress.push(p));
  assert.deepEqual(session.expected.map((e) => e.bar), [2]);
  mic.play('A4');
  assert.equal(progress[0].finished, true);
});

test('Listen: A4 з налаштувань — гітара на 432 Гц дає ті самі ноти', async () => {
  const { mic, listen, settings } = setup();
  await createManageSettings({ settings }).update({ a4: 432 });
  /** @type {string[]} */
  const kinds = [];
  await listen.start(TAB, {}, (p) => kinds.push(p.verdict.kind));
  mic.play('E4', 432);
  mic.play('F4', 432);
  assert.deepEqual(kinds, ['hit', 'hit']);
});

test('Listen: після stop запізнілі кадри не змінюють спробу; повторний stop — не помилка', async () => {
  const { mic, listen } = setup();
  let calls = 0;
  const session = await listen.start(TAB, {}, () => (calls += 1));
  mic.play('E4');
  const late = mic.all[0];
  const summary = await session.stop();
  mic.play('F4', 440, late);
  assert.equal(calls, 1);
  assert.equal(summary.hits, 1);
  assert.deepEqual(await session.stop(), summary);
  assert.equal(mic.active.size, 0);
});

// CLAUDE.md, правило 11: два одночасні start не відкривають два мікрофони. Без черги в сервісі
// обидва старти дійшли б до pitchStream.start, і активних підписок було б дві.
test('Listen: два одночасні start — активний лише останній мікрофон', async () => {
  const { mic, listen } = setup();
  const [first, second] = await Promise.all([listen.start(TAB, {}, () => {}), listen.start(TAB, {}, () => {})]);
  assert.equal(mic.all.length, 2);
  assert.equal(mic.active.size, 1);
  assert.ok(mic.active.has(mic.all[1]));
  assert.notEqual(first, second);
  await second.stop();
  assert.equal(mic.active.size, 0);
});

test('Listen: відмова в мікрофоні передається як є, і наступний start працює', async () => {
  const { settings } = createMemoryStores();
  let deny = true;
  const mic = fakeMic();
  const stream = {
    /** @param {(e: PitchEvent) => void} onPitch */
    start: (onPitch) => (deny ? Promise.reject(new DOMException('ні', 'NotAllowedError')) : mic.stream.start(onPitch)),
  };
  const listen = createListen({ pitchStream: stream, settings: settings.reader });
  await assert.rejects(listen.start(TAB, {}, () => {}), { name: 'NotAllowedError' });
  deny = false;
  const session = await listen.start(TAB, {}, () => {});
  assert.equal(mic.active.size, 1);
  await session.stop();
});

test('Listen: prepare — очікувані події без мікрофона', () => {
  const { listen, mic } = setup();
  assert.equal(listen.prepare(TAB).length, 4);
  assert.equal(mic.all.length, 0);
});

// ── Зациклення (M9, ADR-0027) ────────────────────────────────────────────────────────────────────

test('Listen: зациклення — після кінця фрагмента новий прохід без перевідкриття мікрофона, підсумок кожного проходу', async () => {
  const { mic, listen } = setup();
  /** @type {[number, number][]} */
  const passes = [];
  /** @type {import('../../src/app/listen.js').ListenProgress[]} */
  const progress = [];
  const session = await listen.start(TAB, {}, (p) => progress.push(p), { loop: true, onPass: (s, n) => passes.push([n, s.accuracy ?? -1]) });
  for (const n of ['E4', 'F4', 'G4', 'A4']) mic.play(n);
  for (const n of ['E4', 'G4', 'A4']) mic.play(n); // F4 пропущено в другому проході
  mic.play('E4');
  assert.deepEqual(passes, [[1, 1], [2, 0.75]]);
  assert.equal(session.pass, 3);
  assert.equal(mic.all.length, 1); // мікрофон відкрито один раз
  assert.deepEqual(progress.map((p) => p.pass), [1, 1, 1, 1, 2, 2, 2, 3]);
  const last = await session.stop(); // третій прохід: лише E4
  assert.equal(last.hits, 1);
  assert.equal(last.completed, false);
});

test('Listen: без зациклення фрагмент не починається знову, onPass не викликається', async () => {
  const { mic, listen } = setup();
  let passes = 0;
  const session = await listen.start(TAB, {}, () => {}, { onPass: () => (passes += 1) });
  for (const n of ['E4', 'F4', 'G4', 'A4', 'E4']) mic.play(n);
  assert.equal(passes, 0);
  assert.equal(session.pass, 1);
  assert.equal((await session.stop()).accuracy, 1);
});
