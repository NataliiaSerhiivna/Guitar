// Сервіс Tuner (spec F12, ADR-0022, ADR-0031): розпізнані висоти → найближча струна вибраного строю і відхилення.
// Згасання на октаву обробляє домен (`tunerStep`, пам'ять між кадрами); стан — на одну підписку.
// Налаштування лише читає (записує ManageSettings); мікрофон — через порт PitchStream.
import { withDefaults } from '../domain/settings.js';
import { createTunerState, IN_TUNE_CENTS, TUNINGS, tunerStep } from '../domain/tuner.js';
import { createSerial } from './serial.js';

/**
 * Що показує тюнер на одну розпізнану висоту; `hz` — частота, за якою пораховано струну й центи (кадр згасання на октаву згорнуто до звучної ноти).
 * @typedef {{ string: number, target: string, cents: number, inTune: boolean, hz: number, t: number }} TunerReading
 */

/**
 * @param {{
 *   pitchStream: import('../ports/pitch-stream.js').PitchStream,
 *   settings: import('../ports/storage.js').SettingsReader,
 * }} deps
 */
export function createTuner({ pitchStream, settings }) {
  return {
    /** Межа «налаштовано», центів у кожен бік — та сама, що в `tunerReading` (для шкали в UI). */
    inTuneCents: IN_TUNE_CENTS,

    /** Id строїв у порядку показу. */
    tunings: /** @type {import('../domain/tuner.js').TuningId[]} */ (Object.keys(TUNINGS)),

    /**
     * Стрій за id (ноти в порядку струн, `[0]` — 1-ша).
     * @param {import('../domain/tuner.js').TuningId} id
     */
    tuning: (id) => TUNINGS[id],

    /**
     * Вмикає мікрофон. Стрій і A4 беруться з налаштувань; `reloadSettings` перечитує їх без
     * перезапуску мікрофона (після зміни через ManageSettings).
     * Відмова в мікрофоні — відхилений проміс з `DOMException` (порт PitchStream).
     * @param {(reading: TunerReading) => void} onReading
     */
    async start(onReading) {
      let current = withDefaults(await settings.get());
      let state = createTunerState();
      const subscription = await pitchStream.start((event) => {
        const step = tunerStep(state, event, TUNINGS[current.tuningId], current.a4);
        state = step.state;
        onReading({ ...step.reading, t: event.t });
      });
      // Перечитування по черзі (CLAUDE.md, правило 11): дві швидкі зміни дають два читання, і без черги
      // старіше, що відповіло пізніше, лишило б тюнер на старих налаштуваннях (`/code-review` фінального огляду).
      const serial = createSerial();
      return {
        stop: () => subscription.stop(),
        reloadSettings: () =>
          serial(async () => {
            const next = withDefaults(await settings.get());
            // Звучна нота в стані — ціле MIDI від старого A4: з іншим еталоном вона інша нота (ADR-0031).
            if (next.a4 !== current.a4) state = createTunerState();
            current = next;
            return current;
          }),
      };
    },
  };
}

/** @typedef {ReturnType<typeof createTuner>} Tuner */
