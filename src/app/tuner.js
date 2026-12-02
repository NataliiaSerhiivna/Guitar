// Сервіс Tuner (spec F12, ADR-0022): розпізнані висоти → найближча струна вибраного строю і відхилення.
// Налаштування лише читає (записує ManageSettings); мікрофон — через порт PitchStream.
import { withDefaults } from '../domain/settings.js';
import { IN_TUNE_CENTS, TUNINGS, tunerReading } from '../domain/tuner.js';
import { createSerial } from './serial.js';

/**
 * Що показує тюнер на одну розпізнану висоту.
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
      const subscription = await pitchStream.start(({ hz, t }) => {
        onReading({ ...tunerReading(hz, TUNINGS[current.tuningId], current.a4), hz, t });
      });
      // Перечитування по черзі (CLAUDE.md, правило 11): дві швидкі зміни дають два читання, і без черги
      // старіше, що відповіло пізніше, лишило б тюнер на старих налаштуваннях (`/code-review` фінального огляду).
      const serial = createSerial();
      return {
        stop: () => subscription.stop(),
        reloadSettings: () =>
          serial(async () => {
            current = withDefaults(await settings.get());
            return current;
          }),
      };
    },
  };
}

/** @typedef {ReturnType<typeof createTuner>} Tuner */
