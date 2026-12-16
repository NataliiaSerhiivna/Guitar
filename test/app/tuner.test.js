// Сервіси ManageSettings і Tuner (M8, ADR-0022) з адаптерами в пам'яті і фейковим PitchStream.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStores } from '../../src/adapters/memory/memory-stores.js';
import { createManageSettings, SettingsError } from '../../src/app/manage-settings.js';
import { createTuner } from '../../src/app/tuner.js';
import { midiToHz, noteNameToMidi } from '../../src/domain/pitch.js';

/** Фейковий мікрофон: тест сам «грає» висоти через `emit`. */
function fakePitchStream() {
  /** @type {((e: import('../../src/ports/pitch-stream.js').PitchEvent) => void) | null} */
  let listener = null;
  let stops = 0;
  return {
    stream: {
      /** @param {(e: import('../../src/ports/pitch-stream.js').PitchEvent) => void} onPitch */
      async start(onPitch) {
        listener = onPitch;
        return { stop: async () => void (stops += 1, (listener = null)) };
      },
    },
    /** @param {number} hz @param {{ t?: number, rms?: number }} [at] */
    emit: (hz, { t = 0, rms = 0.5 } = {}) => listener?.({ hz, confidence: 0.99, rms, t }),
    stops: () => stops,
  };
}

function services() {
  const { settings } = createMemoryStores();
  const mic = fakePitchStream();
  return {
    settings,
    mic,
    manageSettings: createManageSettings({ settings }),
    tuner: createTuner({ pitchStream: mic.stream, settings: settings.reader }),
  };
}

test('ManageSettings: без збереженого — A4 440 і стандартний стрій, нічого не записано', async () => {
  const { manageSettings, settings } = services();
  assert.deepEqual(await manageSettings.get(), { a4: 440, tuningId: 'standard' });
  assert.equal(await settings.reader.get(), undefined);
});

test('ManageSettings: update змінює лише вказане і зберігає повні налаштування', async () => {
  const { manageSettings, settings } = services();
  assert.deepEqual(await manageSettings.update({ tuningId: 'drop-d' }), { a4: 440, tuningId: 'drop-d' });
  await manageSettings.update({ a4: 442 });
  assert.deepEqual(await settings.reader.get(), { a4: 442, tuningId: 'drop-d' });
});

test('ManageSettings: два одночасні update не гублять жодної зміни (CLAUDE.md, правило 11)', async () => {
  const { manageSettings, settings } = services();
  const [first, second] = await Promise.all([manageSettings.update({ a4: 442 }), manageSettings.update({ tuningId: 'drop-d' })]);
  assert.deepEqual(first, { a4: 442, tuningId: 'standard' });
  assert.deepEqual(second, { a4: 442, tuningId: 'drop-d' });
  assert.deepEqual(await settings.reader.get(), { a4: 442, tuningId: 'drop-d' });
});

test('ManageSettings: одночасні update зі сховищем, що відповідає не по черзі, — останнє слово за останнім викликом', async () => {
  const { settings } = createMemoryStores();
  // Сховище, де перше читання відповідає повільніше за друге: без черги друге update записало б
  // { a4: 440, tuningId: 'drop-d' }, а перше потім — { a4: 442, tuningId: 'standard' }.
  let reads = 0;
  const slowFirstRead = {
    reader: {
      // Значення прочитано одразу, а віддається пізніше — як IndexedDB, що відповідає не по черзі.
      get: async () => {
        reads += 1;
        const value = await settings.reader.get();
        if (reads === 1) await new Promise((resolve) => setTimeout(resolve, 20));
        return value;
      },
    },
    writer: settings.writer,
  };
  const manageSettings = createManageSettings({ settings: slowFirstRead });
  await Promise.all([manageSettings.update({ a4: 442 }), manageSettings.update({ tuningId: 'drop-d' })]);
  assert.deepEqual(await settings.reader.get(), { a4: 442, tuningId: 'drop-d' });
});

test('ManageSettings: збій запису не зупиняє черги — наступне update виконується', async () => {
  const { settings } = createMemoryStores();
  let fail = true;
  const flaky = {
    reader: settings.reader,
    writer: {
      put: async (/** @type {import('../../src/domain/settings.js').Settings} */ value) => {
        if (fail) {
          fail = false;
          throw new DOMException('диск', 'QuotaExceededError');
        }
        return settings.writer.put(value);
      },
    },
  };
  const manageSettings = createManageSettings({ settings: flaky });
  const results = await Promise.allSettled([manageSettings.update({ a4: 442 }), manageSettings.update({ tuningId: 'drop-d' })]);
  assert.equal(results[0].status, 'rejected');
  assert.equal(results[1].status, 'fulfilled');
  assert.deepEqual(await settings.reader.get(), { a4: 440, tuningId: 'drop-d' });
});

test('ManageSettings: неправильні поля — SettingsError з усіма помилками, нічого не записано', async () => {
  const { manageSettings, settings } = services();
  await assert.rejects(
    manageSettings.update(/** @type {any} */ ({ a4: 10, tuningId: 'open-g' })),
    (/** @type {SettingsError} */ e) => e instanceof SettingsError && e.errors.length === 2,
  );
  assert.equal(await settings.reader.get(), undefined);
});

test('Tuner: точна E2 у стандартному строї — 6-та струна, налаштовано', async () => {
  const { tuner, mic } = services();
  /** @type {import('../../src/app/tuner.js').TunerReading[]} */
  const readings = [];
  await tuner.start((r) => readings.push(r));
  mic.emit(midiToHz(noteNameToMidi('E2')));
  assert.equal(readings.length, 1);
  assert.equal(readings[0].string, 6);
  assert.equal(readings[0].target, 'E2');
  assert.equal(readings[0].inTune, true);
});

test('Tuner: стрій і A4 беруться з налаштувань (Drop D, 432 Гц)', async () => {
  const { tuner, mic, manageSettings } = services();
  await manageSettings.update({ tuningId: 'drop-d', a4: 432 });
  /** @type {import('../../src/app/tuner.js').TunerReading[]} */
  const readings = [];
  await tuner.start((r) => readings.push(r));
  mic.emit(midiToHz(noteNameToMidi('D2'), 432));
  assert.equal(readings[0].target, 'D2');
  assert.ok(Math.abs(readings[0].cents) < 1e-9);
});

test('Tuner: reloadSettings застосовує новий стрій без перезапуску мікрофона', async () => {
  const { tuner, mic, manageSettings } = services();
  /** @type {import('../../src/app/tuner.js').TunerReading[]} */
  const readings = [];
  const session = await tuner.start((r) => readings.push(r));
  const eb2 = midiToHz(noteNameToMidi('Eb2'));
  mic.emit(eb2);
  assert.equal(readings[0].target, 'E2');
  await manageSettings.update({ tuningId: 'half-step-down' });
  assert.deepEqual(await session.reloadSettings(), { a4: 440, tuningId: 'half-step-down' });
  mic.emit(eb2);
  assert.equal(readings[1].target, 'Eb2');
  assert.equal(readings[1].inTune, true);
  assert.equal(mic.stops(), 0);
});

test('Tuner: два одночасні reloadSettings — старіше читання, що відповіло пізніше, не перезаписує новішого (правило 11)', async () => {
  const { settings } = createMemoryStores();
  const mic = fakePitchStream();
  const manageSettings = createManageSettings({ settings });
  // Сховище, де вибране читання віддає значення із запізненням — як IndexedDB, що відповідає не по черзі.
  let slow = false;
  const reader = {
    get: async () => {
      const value = await settings.reader.get();
      if (slow) {
        slow = false;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      return value;
    },
  };
  const tuner = createTuner({ pitchStream: mic.stream, settings: reader });
  /** @type {import('../../src/app/tuner.js').TunerReading[]} */
  const readings = [];
  const session = await tuner.start((r) => readings.push(r));
  // Як tuner-view після двох швидких змін: кожна — update, потім reloadSettings, без await між ними.
  await manageSettings.update({ tuningId: 'drop-d' });
  slow = true;
  const first = session.reloadSettings();
  await manageSettings.update({ tuningId: 'half-step-down' });
  const second = session.reloadSettings();
  await Promise.all([first, second]);
  mic.emit(midiToHz(noteNameToMidi('Eb2')));
  assert.equal(readings[0].target, 'Eb2', 'тюнер на останньому збереженому строї');
});

test('Tuner (П4): стан живе між подіями — згасання G3, де детектор чує G4, лишається 3-ю струною', async () => {
  const { tuner, mic } = services();
  /** @type {import('../../src/app/tuner.js').TunerReading[]} */
  const readings = [];
  await tuner.start((r) => readings.push(r));
  const [g3, g4] = [midiToHz(noteNameToMidi('G3')), midiToHz(noteNameToMidi('G4'))];
  [[g3, 0.5], [g3, 0.2], [g3, 0.05], [g4, 0.045], [g4, 0.045], [g4, 0.04]].forEach(([hz, rms], i) => mic.emit(hz, { t: 21 * i, rms }));
  assert.deepEqual(readings.map((r) => r.string), [3, 3, 3, 3, 3, 3]);
  // Нова підписка починає з чистого стану: перший G4 — уже 1-ша струна.
  const fresh = services();
  /** @type {import('../../src/app/tuner.js').TunerReading[]} */
  const other = [];
  await fresh.tuner.start((r) => other.push(r));
  fresh.mic.emit(g4, { t: 0, rms: 0.045 });
  assert.equal(other[0].string, 1);
});

test('Tuner (П4): зміна A4 скидає звучну ноту — вона рахувалась від старого еталона', async () => {
  const { tuner, mic, manageSettings } = services();
  /** @type {import('../../src/app/tuner.js').TunerReading[]} */
  const readings = [];
  const session = await tuner.start((r) => readings.push(r));
  const g3 = midiToHz(noteNameToMidi('G3'));
  [0.5, 0.2, 0.05].forEach((rms, i) => mic.emit(g3, { t: 21 * i, rms }));
  await manageSettings.update({ a4: 415 });
  await session.reloadSettings();
  // G4 при A4 = 415 тихо, без паузи: стара звучна нота (G3 від 440) — це G#3 від 415, стрибок 11, і без
  // скидання стан лишився б від іншого еталона; після скидання звучної ноти немає — показ як є, 1-ша струна.
  mic.emit(midiToHz(noteNameToMidi('G4'), 415), { t: 63, rms: 0.045 });
  assert.equal(readings.at(-1)?.string, 1);
  assert.equal(readings.at(-1)?.target, 'E4');
});

test('Tuner: stop вимикає мікрофон', async () => {
  const { tuner, mic } = services();
  const session = await tuner.start(() => {});
  await session.stop();
  assert.equal(mic.stops(), 1);
});

test('Tuner: відмова в мікрофоні передається як є', async () => {
  const { settings } = createMemoryStores();
  const denied = { start: async () => Promise.reject(new DOMException('ні', 'NotAllowedError')) };
  const tuner = createTuner({ pitchStream: denied, settings: settings.reader });
  await assert.rejects(tuner.start(() => {}), { name: 'NotAllowedError' });
});

test('Tuner: строї для вибору — стандартний, на півтону нижче, Drop D', () => {
  const { tuner } = services();
  assert.deepEqual(tuner.tunings, ['standard', 'half-step-down', 'drop-d']);
  assert.deepEqual([...tuner.tuning('drop-d')], ['E4', 'B3', 'G3', 'D3', 'A2', 'D2']);
});
