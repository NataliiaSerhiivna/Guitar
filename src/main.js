// Точка збирання (composition root).
// Лише тут адаптери під'єднуються до сервісів застосунку і передаються в UI
// (див. docs/architecture.md, «Правила залежностей»). Жоден інший модуль цей файл не імпортує.
// Хто яке сховище отримує, вирішує compose (src/app/compose.js), і це перевіряє test/app/compose.test.js.
import pdfWorkerSrc from 'pdfjs-dist/legacy/build/pdf.worker.mjs?url';
import { DB_NAME, openRecordStores } from './adapters/indexeddb/indexeddb-stores.js';
import { openOpfsFileStore, RECORDINGS_FOLDER, SOURCES_FOLDER } from './adapters/opfs/opfs-file-store.js';
import { createPdfTabParser } from './adapters/pdf-tab-parser.js';
import { createAjvTabValidator } from './adapters/ajv-tab-validator.js';
import { createIntlCalendar, createRandomIds, createSystemClock, createWebCryptoHasher, createWebLocks, createConsoleLogger, createStoragePersistence, createTimer } from './adapters/system.js';
import { createServiceWorkerUpdates } from './adapters/pwa.js';
import { createWebAudioPitchStream } from './adapters/audio/web-audio-pitch-stream.js';
import { createIntervalWaker, createWebAudioClock } from './adapters/audio/web-audio-metronome.js';
import { createMediaRecorder } from './adapters/audio/media-recorder.js';
import { compose } from './app/compose.js';
import { mountSections } from './ui/sections.js';
import { showAppNotice } from './ui/app-notice.js';
import { messageOf } from './ui/errors.js';
import { reloadWhenIdle, showUpdateAvailable } from './ui/update-notice.js';
import { mountStorageStatus } from './ui/storage-status.js';

/** Тексти для БД, відкритої в кількох вкладках (ADR-0022, п. 5). */
const TAB_MESSAGES = Object.freeze({
  blocked: 'Застосунок відкрито ще в іншій вкладці (старішої версії). Закрийте інші вкладки застосунку — і робота продовжиться тут.',
  versionChange: 'Застосунок оновився в іншій вкладці. Перезавантажте сторінку, щоб продовжити.',
});

async function start() {
  let hideBlocked = () => {};
  // Сервісів ще немає, коли БД відкривається; після compose — чекати кінця запису (ADR-0029).
  /** @type {() => Promise<void>} */
  let closeWhenReady = async () => {};
  const { stores } = await openRecordStores(DB_NAME, {
    closeWhenReady: () => closeWhenReady(),
    onBlocked: () => {
      hideBlocked();
      hideBlocked = showAppNotice(TAB_MESSAGES.blocked);
    },
    onVersionChange: () => showAppNotice(TAB_MESSAGES.versionChange, { reload: true }),
  });
  // Інші вкладки закрито — відкриття продовжилося, повідомлення більше не потрібне.
  hideBlocked();
  const sw = createServiceWorkerUpdates();
  const services = compose({
    records: stores,
    files: { sources: await openOpfsFileStore(SOURCES_FOLDER), recordings: await openOpfsFileStore(RECORDINGS_FOLDER) },
    // Таблиця «розширення → парсер» (правило 5 CLAUDE.md). ASCII (M3) пропущено — spec F2.
    tabSources: { pdf: createPdfTabParser({ workerSrc: pdfWorkerSrc }) },
    validator: createAjvTabValidator(),
    pitchStream: createWebAudioPitchStream(),
    recorder: createMediaRecorder(),
    locks: createWebLocks(),
    audioClock: createWebAudioClock(),
    waker: createIntervalWaker(),
    hasher: createWebCryptoHasher(),
    clock: createSystemClock(),
    calendar: createIntlCalendar(),
    ids: createRandomIds(),
    logger: createConsoleLogger(),
    updater: sw.updater,
    persistence: createStoragePersistence(),
    timer: createTimer(),
  });
  // Інша вкладка відкриває новішу версію БД, а тут іде запис: з'єднання закривається лише після «Стоп».
  closeWhenReady = () => services.record.idle();
  // Офлайн і оновлення (M13, ADR-0029): «Оновити» і перезавантаження чекають кінця запису.
  sw.register({ onNeedRefresh: () => showUpdateAvailable(services.appUpdate), onControlling: () => reloadWhenIdle(services.appUpdate) });
  // Відновлення незавершених записів (F17, ADR-0028). Не чекаємо: списки записів самі стоять за ним у черзі Record.
  // Позначка `data-recordings-recovered` на <html> — відновлення скінчилося (успішно чи ні): e2e читають OPFS лише після неї,
  // щоб не застати відновлення посеред роботи (plan.md «Знахідки» M13).
  services.record
    .recover()
    .catch((error) => showAppNotice(`Незавершені записи не відновлено: ${messageOf(error)}`))
    .finally(() => document.documentElement.setAttribute('data-recordings-recovered', ''));
  const nav = document.querySelector('nav.sidebar');
  const content = document.getElementById('app');
  if (nav instanceof HTMLElement && content) {
    mountSections(services, nav, content);
    // Захист сховища від очищення просимо під час запуску; результат — рядок унизу бічної панелі.
    mountStorageStatus(services.storageGuard, nav);
  }
}

start();
