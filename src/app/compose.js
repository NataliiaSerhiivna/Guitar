// Збирання сервісів зі сховищ і адаптерів (ADR-0018, ADR-0019). Викликає src/main.js зі справжніми адаптерами,
// а тест під'єднання (test/app/compose.test.js) — з адаптерами в пам'яті і з фабриками-шпигунами.
// Тут видно, кому передано кожного записувача: його отримує лише власник із таблиці «Сховища» в architecture.md.
import { createImportTab } from './import-tab.js';
import { createManageSongs } from './manage-songs.js';

/**
 * Фабрики сервісів за назвами з architecture.md (таблиця «Сховища», колонка «Єдиний записувач»).
 * Тест під'єднання підміняє їх, щоб побачити залежності кожного сервісу.
 */
export const FACTORIES = Object.freeze({ ManageSongs: createManageSongs, ImportTab: createImportTab });

/**
 * @typedef {{
 *   records: import('../ports/storage.js').RecordStores,
 *   files: { sources: import('../ports/storage.js').FileStore, recordings: import('../ports/storage.js').FileStore },
 *   tabSources: Readonly<Record<string, import('../ports/tab-source.js').TabSource>>,
 *   validator: import('../ports/tab-validator.js').TabValidator,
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
  const manageSongs = factories.ManageSongs({ songs: records.songs, clock: env.clock, ids: env.ids });
  const importTab = factories.ImportTab({
    sources: env.tabSources,
    validator: env.validator,
    tabs: records.tabs,
    files: files.sources,
    hasher: env.hasher,
    manageSongs,
  });
  return { manageSongs, importTab };
}

/** @typedef {ReturnType<typeof compose>} Services */
