// Точка збирання (composition root).
// Лише тут адаптери під'єднуються до сервісів застосунку і передаються в UI
// (див. docs/architecture.md, «Правила залежностей»). Жоден інший модуль цей файл не імпортує.
// Хто яке сховище отримує, вирішує compose (src/app/compose.js), і це перевіряє test/app/compose.test.js.
import pdfWorkerSrc from 'pdfjs-dist/legacy/build/pdf.worker.mjs?url';
import { DB_NAME, openRecordStores } from './adapters/indexeddb/indexeddb-stores.js';
import { openOpfsFileStore, RECORDINGS_FOLDER, SOURCES_FOLDER } from './adapters/opfs/opfs-file-store.js';
import { createPdfTabParser } from './adapters/pdf-tab-parser.js';
import { createAjvTabValidator } from './adapters/ajv-tab-validator.js';
import { createIntlCalendar, createRandomIds, createSystemClock, createWebCryptoHasher, createWebLocks, createConsoleLogger } from './adapters/system.js';
import { createWebAudioPitchStream } from './adapters/audio/web-audio-pitch-stream.js';
import { createIntervalWaker, createWebAudioClock } from './adapters/audio/web-audio-metronome.js';
import { createMediaRecorder } from './adapters/audio/media-recorder.js';
import { compose } from './app/compose.js';
import { mountSections } from './ui/sections.js';
import { showAppNotice } from './ui/app-notice.js';

/** Тексти для БД, відкритої в кількох вкладках (ADR-0022, п. 5). */
const TAB_MESSAGES = Object.freeze({
  blocked: 'Застосунок відкрито ще в іншій вкладці (старішої версії). Закрийте інші вкладки застосунку — і робота продовжиться тут.',
  versionChange: 'Застосунок оновився в іншій вкладці. Перезавантажте сторінку, щоб продовжити.',
});

async function start() {
  let hideBlocked = () => {};
  const { stores } = await openRecordStores(DB_NAME, {
    onBlocked: () => {
      hideBlocked();
      hideBlocked = showAppNotice(TAB_MESSAGES.blocked);
    },
    onVersionChange: () => showAppNotice(TAB_MESSAGES.versionChange, { reload: true }),
  });
  // Інші вкладки закрито — відкриття продовжилося, повідомлення більше не потрібне.
  hideBlocked();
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
  });
  // Відновлення незавершених записів (F17, ADR-0028). Не чекаємо: списки записів самі стоять за ним у черзі Record.
  services.record.recover().catch((error) => showAppNotice(`Незавершені записи не відновлено: ${error instanceof Error ? error.message : String(error)}`));
  const nav = document.querySelector('nav.sidebar');
  const content = document.getElementById('app');
  if (nav instanceof HTMLElement && content) mountSections(services, nav, content);
}

start();
