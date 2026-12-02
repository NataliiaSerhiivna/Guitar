// Справжні адаптери сховищ (IndexedDB, OPFS) у Chrome проти того самого контракту,
// що й адаптери в пам'яті в Node (test/contracts/storage-contract.js, ADR-0018).
// Модулі імпортуються в сторінці через dev-сервер Vite; кожен випадок — у свіжій БД / папці OPFS.
/* global indexedDB */
import { test, expect } from '@playwright/test';
import { FILE_CASES, RECORD_CASES } from '../test/contracts/storage-contract.js';

const CONTRACT = '/test/contracts/storage-contract.js';
const IDB = '/src/adapters/indexeddb/indexeddb-stores.js';
const OPFS = '/src/adapters/opfs/opfs-file-store.js';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

for (const { name } of RECORD_CASES) {
  test(`IndexedDB — ${name}`, async ({ page }) => {
    const failure = await page.evaluate(
      async ({ caseName, modules }) => {
        const { RECORD_CASES: cases } = await import(modules.CONTRACT);
        const { openRecordStores, deleteRecordStores } = await import(modules.IDB);
        const dbName = `contract-${crypto.randomUUID()}`;
        const { stores, close } = await openRecordStores(dbName);
        try {
          await cases.find((/** @type {{ name: string }} */ c) => c.name === caseName).run(stores);
          return null;
        } catch (error) {
          return String(/** @type {Error} */ (error)?.stack ?? error);
        } finally {
          close();
          await deleteRecordStores(dbName);
        }
      },
      { caseName: name, modules: { CONTRACT, IDB } },
    );
    expect(failure).toBeNull();
  });
}

for (const { name } of FILE_CASES) {
  test(`OPFS — ${name}`, async ({ page }) => {
    const failure = await page.evaluate(
      async ({ caseName, modules }) => {
        const { FILE_CASES: cases } = await import(modules.CONTRACT);
        const { openOpfsFileStore, deleteOpfsFolder } = await import(modules.OPFS);
        const folder = `contract-${crypto.randomUUID()}`;
        try {
          await cases.find((/** @type {{ name: string }} */ c) => c.name === caseName).run(await openOpfsFileStore(folder));
          return null;
        } catch (error) {
          return String(/** @type {Error} */ (error)?.stack ?? error);
        } finally {
          await deleteOpfsFolder(folder);
        }
      },
      { caseName: name, modules: { CONTRACT, OPFS } },
    );
    expect(failure).toBeNull();
  });
}

// Контракт FileReader (src/ports/storage.js): чого немає — `undefined`, а не помилка. В OPFS файл може зникнути
// між пошуком і читанням (браузер підміняє його на close() дописування іншої вкладки) — тоді `getFile()` кидає
// NotFoundError. Адаптерові в пам'яті так не буває, тож випадок — лише тут, на справжньому OPFS.
test('OPFS — файли: файл зник між пошуком і читанням — read повертає undefined, а не NotFoundError', async ({ page }) => {
  const result = await page.evaluate(
    async ({ modules }) => {
      const { createOpfsFileStore, deleteOpfsFolder } = await import(modules.OPFS);
      const folder = `vanish-${crypto.randomUUID()}`;
      const root = await navigator.storage.getDirectory();
      const dir = await root.getDirectoryHandle(folder, { create: true });
      try {
        await createOpfsFileStore(dir).writer.write('a.webm', new Uint8Array([1]));
        // Папка, у якій файл зникає одразу після того, як його знайдено.
        const vanishing = {
          getFileHandle: async (/** @type {string} */ name, /** @type {any} */ options) => {
            const handle = await dir.getFileHandle(name, options);
            await dir.removeEntry(name);
            return handle;
          },
          removeEntry: (/** @type {string} */ name) => dir.removeEntry(name),
          entries: () => dir.entries(),
        };
        try {
          const read = await createOpfsFileStore(vanishing).reader.read('a.webm');
          return { read: read === undefined ? 'undefined' : 'blob' };
        } catch (error) {
          return { read: `throws ${/** @type {Error} */ (error).name}` };
        }
      } finally {
        await deleteOpfsFolder(folder);
      }
    },
    { modules: { OPFS } },
  );
  expect(result).toEqual({ read: 'undefined' });
});

test('дані лишаються після перезавантаження сторінки; папки OPFS не бачать файлів одна одної', async ({ page }) => {
  const names = { db: `persist-${Date.now()}`, a: `persist-a-${Date.now()}`, b: `persist-b-${Date.now()}` };

  await page.evaluate(
    async ({ names, modules }) => {
      const { openRecordStores } = await import(modules.IDB);
      const { openOpfsFileStore } = await import(modules.OPFS);
      const { stores, close } = await openRecordStores(names.db);
      await stores.songs.writer.put({
        id: 's1', title: 'Мовчати', artist: '—', status: 'learning', level: 40, sourceFileId: 'aa.pdf', createdAt: 1,
      });
      await stores.recordings.writer.put({
        id: 'r1', songId: 's1', startedAt: 1, durationMs: 0, file: 'r1.webm', finalized: false,
      });
      close();
      const files = await openOpfsFileStore(names.a);
      await files.writer.append('r1.webm', new Uint8Array([1, 2]));
      await files.writer.append('r1.webm', new Uint8Array([3]));
    },
    { names, modules: { IDB, OPFS } },
  );

  await page.reload();

  const after = await page.evaluate(
    async ({ names, modules }) => {
      const { openRecordStores, deleteRecordStores } = await import(modules.IDB);
      const { openOpfsFileStore, deleteOpfsFolder } = await import(modules.OPFS);
      const { stores, close } = await openRecordStores(names.db);
      const song = await stores.songs.reader.get('s1');
      const unfinalized = await stores.recordings.reader.listUnfinalized();
      close();
      const a = await openOpfsFileStore(names.a);
      const b = await openOpfsFileStore(names.b);
      const blob = await a.reader.read('r1.webm');
      const result = {
        title: song?.title,
        unfinalized: unfinalized.map((/** @type {{ id: string, finalized: boolean }} */ r) => [r.id, r.finalized]),
        bytes: blob ? [...new Uint8Array(await blob.arrayBuffer())] : null,
        otherFolder: await b.reader.list(),
      };
      await deleteRecordStores(names.db);
      await deleteOpfsFolder(names.a);
      await deleteOpfsFolder(names.b);
      return result;
    },
    { names, modules: { IDB, OPFS } },
  );

  expect(after).toEqual({ title: 'Мовчати', unfinalized: [['r1', false]], bytes: [1, 2, 3], otherFolder: [] });
});

test('міграція БД 1 → 2 (M8): наявні пісні лишаються, з\'являється порожнє сховище settings', async ({ page }) => {
  const name = `migrate-${Date.now()}`;
  const after = await page.evaluate(
    async ({ name, modules }) => {
      // БД версії 1, як до M8: сирим API, бо адаптер відкриває лише поточну версію.
      // Для міграції 1 → 2 важить лише oldVersion = 1 і наявні дані, тож тут лише `songs`.
      await new Promise((resolve, reject) => {
        const open = indexedDB.open(name, 1);
        open.onupgradeneeded = () => open.result.createObjectStore('songs', { keyPath: 'id' });
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction('songs', 'readwrite');
          tx.objectStore('songs').put({ id: 's1', title: 'Мовчати', artist: '—', status: 'learning', sourceFileId: 'aa.pdf', createdAt: 1 });
          tx.oncomplete = () => {
            open.result.close();
            resolve(undefined);
          };
        };
      });
      const { openRecordStores, deleteRecordStores, DB_VERSION } = await import(modules.IDB);
      const { stores, close } = await openRecordStores(name);
      const result = {
        version: DB_VERSION,
        title: (await stores.songs.reader.get('s1'))?.title,
        settingsBefore: (await stores.settings.reader.get()) ?? null,
      };
      await stores.settings.writer.put({ a4: 441, tuningId: 'standard' });
      Object.assign(result, { settingsAfter: await stores.settings.reader.get() });
      close();
      await deleteRecordStores(name);
      return result;
    },
    { name, modules: { IDB } },
  );
  expect(after).toEqual({ version: 2, title: 'Мовчати', settingsBefore: null, settingsAfter: { a4: 441, tuningId: 'standard' } });
});
