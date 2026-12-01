// Збирання сервісів зі сховищ і адаптерів (ADR-0018, ADR-0019). Викликає src/main.js зі справжніми адаптерами,
// а тест під'єднання (test/app/compose.test.js) — з адаптерами в пам'яті і з фабриками-шпигунами.
// Тут видно, кому передано кожного записувача: його отримує лише власник із таблиці «Сховища» в architecture.md.
import { createImportTab } from './import-tab.js';
import { createListen } from './listen.js';
import { createManageSongs } from './manage-songs.js';
import { createManageSettings } from './manage-settings.js';
import { createTuner } from './tuner.js';

/**
 * Фабрики сервісів за назвами з architecture.md (таблиця «Сховища», колонка «Єдиний записувач»).
 * Тест під'єднання підміняє їх, щоб побачити залежності кожного сервісу.
 */
export const FACTORIES = Object.freeze({
  ManageSongs: createManageSongs,
  ImportTab: createImportTab,
  ManageSettings: createManageSettings,
  Tuner: createTuner,
  Listen: createListen,
});

/**
 * @typedef {{
 *   records: import('../ports/storage.js').RecordStores,
 *   files: { sources: import('../ports/storage.js').FileStore, recordings: import('../ports/storage.js').FileStore },
 *   tabSources: Readonly<Record<string, import('../ports/tab-source.js').TabSource>>,
 *   validator: import('../ports/tab-validator.js').TabValidator,
 *   pitchStream: import('../ports/pitch-stream.js').PitchStream,
 *   hasher: import('../ports/system.js').Hasher,
 *   clock: import('../ports/system.js').Clock,
 *   ids: import('../ports/system.js').IdGenerator,
 * }} Environment
 */

/**
 * @param {Environment} env
 * @param {typeof FACTORIES} [factories]
 */
export function compose(env, factories = FACTORIES) {
  const { records, files } = env;
  // ManageSongs — власник пісень і нотаток; таби лише читає (записувач — ImportTab).
  const manageSongs = factories.ManageSongs({ songs: records.songs, notes: records.notes, tabs: records.tabs.reader, clock: env.clock, ids: env.ids });
  const importTab = factories.ImportTab({
    sources: env.tabSources,
    validator: env.validator,
    tabs: records.tabs,
    files: files.sources,
    hasher: env.hasher,
    manageSongs,
  });
  const manageSettings = factories.ManageSettings({ settings: records.settings });
  // Тюнер лише читає налаштування: записувач — у ManageSettings (ADR-0022).
  const tuner = factories.Tuner({ pitchStream: env.pitchStream, settings: records.settings.reader });
  // «Слухаю» (M10, ADR-0025) нічого не записує: налаштування лише читає. Спробу в журнал запише Practice (M11).
  const listen = factories.Listen({ pitchStream: env.pitchStream, settings: records.settings.reader });
  return { manageSongs, importTab, manageSettings, tuner, listen };
}

/** @typedef {ReturnType<typeof compose>} Services */
