// Точка збирання (composition root).
// Лише тут адаптери під'єднуються до сервісів застосунку і передаються в UI
// (див. docs/architecture.md, «Правила залежностей»). Жоден інший модуль цей файл не імпортує.
// Хто яке сховище отримує, вирішує compose (src/app/compose.js), і це перевіряє test/app/compose.test.js.
import pdfWorkerSrc from 'pdfjs-dist/legacy/build/pdf.worker.mjs?url';
import { openRecordStores } from './adapters/indexeddb/indexeddb-stores.js';
import { openOpfsFileStore, RECORDINGS_FOLDER, SOURCES_FOLDER } from './adapters/opfs/opfs-file-store.js';
import { createPdfTabParser } from './adapters/pdf-tab-parser.js';
import { createAjvTabValidator } from './adapters/ajv-tab-validator.js';
import { createRandomIds, createSystemClock, createWebCryptoHasher } from './adapters/system.js';
import { compose } from './app/compose.js';
import './ui/song-library.js';

async function start() {
  const { stores } = await openRecordStores();
  const services = compose({
    records: stores,
    files: { sources: await openOpfsFileStore(SOURCES_FOLDER), recordings: await openOpfsFileStore(RECORDINGS_FOLDER) },
    // Таблиця «розширення → парсер» (правило 5 CLAUDE.md). ASCII (M3) пропущено — spec F2.
    tabSources: { pdf: createPdfTabParser({ workerSrc: pdfWorkerSrc }) },
    validator: createAjvTabValidator(),
    hasher: createWebCryptoHasher(),
    clock: createSystemClock(),
    ids: createRandomIds(),
  });
  const library = /** @type {import('./ui/song-library.js').SongLibrary} */ (document.createElement('song-library'));
  library.services = services;
  document.getElementById('app')?.append(library);
}

start();
