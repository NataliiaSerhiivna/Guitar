// Збирання сервісів зі сховищ і адаптерів (ADR-0018, ADR-0019). Викликає src/main.js зі справжніми адаптерами,
// а тест під'єднання (test/app/compose.test.js) — з адаптерами в пам'яті і з фабриками-шпигунами.
// Тут видно, кому передано кожного записувача: його отримує лише власник із таблиці «Сховища» в architecture.md.
import { createImportTab } from './import-tab.js';
import { createListen } from './listen.js';
import { createManageSongs } from './manage-songs.js';
import { createManageSettings } from './manage-settings.js';
import { createMetronome } from './metronome.js';
import { createPractice } from './practice.js';
import { createProgress } from './progress.js';
import { createRecord } from './record.js';
import { createAppUpdate } from './app-update.js';
import { createStorageGuard } from './storage-guard.js';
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
  Metronome: createMetronome,
  Practice: createPractice,
  Progress: createProgress,
  Record: createRecord,
  AppUpdate: createAppUpdate,
  StorageGuard: createStorageGuard,
});

/**
 * @typedef {{
 *   records: import('../ports/storage.js').RecordStores,
 *   files: { sources: import('../ports/storage.js').FileStore, recordings: import('../ports/storage.js').FileStore },
 *   tabSources: Readonly<Record<string, import('../ports/tab-source.js').TabSource>>,
 *   validator: import('../ports/tab-validator.js').TabValidator,
 *   pitchStream: import('../ports/pitch-stream.js').PitchStream,
 *   recorder: import('../ports/recorder.js').Recorder,
 *   locks: import('../ports/recorder.js').LiveLocks,
 *   audioClock: import('../ports/metronome.js').AudioClock,
 *   waker: import('../ports/metronome.js').Waker,
 *   hasher: import('../ports/system.js').Hasher,
 *   clock: import('../ports/system.js').Clock,
 *   calendar: import('../ports/system.js').Calendar,
 *   ids: import('../ports/system.js').IdGenerator,
 *   logger: import('../ports/system.js').Logger,
 *   updater: import('../ports/system.js').AppUpdater,
 *   persistence: import('../ports/system.js').StoragePersistence,
 *   timer: import('../ports/system.js').Timer,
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
  // «Слухаю» (M10, ADR-0025) нічого не записує: налаштування лише читає.
  const listen = factories.Listen({ pitchStream: env.pitchStream, settings: records.settings.reader });
  // Метроном (M9, ADR-0007) нічого не читає й не пише: лише годинник аудіо й будильник.
  const metronome = factories.Metronome({ clock: env.audioClock, waker: env.waker });
  // Practice — власник журналу занять: обгортає Listen і записує спробу (M11, ADR-0026). Від метронома —
  // лише стан і підписка: темп проходу йде в `bpmPercent` (ADR-0027).
  const practice = factories.Practice({
    listen,
    sessions: records.sessions.writer,
    clock: env.clock,
    ids: env.ids,
    metronome: { status: () => metronome.status(), subscribe: (/** @type {any} */ fn) => metronome.subscribe(fn) },
  });
  // Progress лише читає журнал і пісні: статистика рахується з журналу (ADR-0008). Від Practice — лише
  // очікування розпочатих записів, щоб не прочитати журнал до запису щойно зупиненої спроби.
  const progress = factories.Progress({
    sessions: records.sessions.reader,
    songs: records.songs.reader,
    calendar: env.calendar,
    practice: { settled: () => practice.settled() },
  });
  // Record — власник обох сховищ записів: метаданих і папки звуку (M12, ADR-0028). Їхню узгодженість тримає
  // порядок кроків в одному сервісі, а не домовленість двох.
  const record = factories.Record({
    recordings: records.recordings,
    files: files.recordings,
    recorder: env.recorder,
    locks: env.locks,
    clock: env.clock,
    ids: env.ids,
    calendar: env.calendar,
    logger: env.logger,
  });
  // Оновлення застосунку (M13, ADR-0029) нічого не пише: від Record — лише «чи йде запис» (тут і в інших
  // вкладках), щоб не перезавантажити сторінку посеред нього.
  const appUpdate = factories.AppUpdate({
    record: {
      busy: () => record.busy(),
      idle: () => record.idle(),
      busyAnywhere: () => record.busyAnywhere(),
      idleAnywhere: () => record.idleAnywhere(),
    },
    updater: env.updater,
    timer: env.timer,
  });
  // Захист сховища від очищення (M13): лише просить браузер, жодного сховища застосунку не пише.
  const storageGuard = factories.StorageGuard({ persistence: env.persistence });
  return { manageSongs, importTab, manageSettings, tuner, listen, metronome, practice, progress, record, appUpdate, storageGuard };
}

/** @typedef {ReturnType<typeof compose>} Services */
