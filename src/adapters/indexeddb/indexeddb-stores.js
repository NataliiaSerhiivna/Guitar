// Адаптер IndexedDB (ADR-0002, ADR-0018) для портів src/ports/storage.js через `idb`.
// Одна БД — усі структуровані сховища з таблиці «Сховища» в architecture.md.
// Поведінку перевіряє той самий контракт, що й адаптер у пам'яті (e2e/storage.spec.js).
// Ключові поля (`KEY_FIELDS`) перевіряються до запису: інакше IndexedDB мовчки не індексує запис
// без поля індексу, і той зникає зі списків, а адаптер у пам'яті його показує.
import { deleteDB, openDB } from 'idb';
import { assertKeys } from '../storage-rules.js';

export const DB_NAME = 'guitar-diary';

/**
 * Міграції за версіями: `MIGRATIONS[v]` переводить БД з версії v у v + 1.
 * Нова версія — новий елемент у кінці; старі не змінюються, бо в когось БД уже на них.
 * @type {((db: import('idb').IDBPDatabase) => void)[]}
 */
const MIGRATIONS = [
  (db) => {
    // Унікальний індекс: один оригінал (SHA-256) — один таб.
    db.createObjectStore('tabs', { keyPath: 'id' }).createIndex('sourceHash', 'sourceHash', { unique: true });
    db.createObjectStore('songs', { keyPath: 'id' });
    // Записи з однаковим ключем індексу IndexedDB віддає за первинним ключем (id) —
    // звідси порядок «…, за однакового значення — за id» у контракті.
    db.createObjectStore('notes', { keyPath: 'id' }).createIndex('songId', 'songId');
    const sessions = db.createObjectStore('sessions', { keyPath: 'id' });
    sessions.createIndex('at', 'at');
    sessions.createIndex('songId_at', ['songId', 'at']);
    const recordings = db.createObjectStore('recordings', { keyPath: 'id' });
    recordings.createIndex('songId_startedAt', ['songId', 'startedAt']);
    // boolean не може бути ключем індексу IndexedDB, тож у сховищі finalized — 0/1 (див. toRow/fromRow).
    recordings.createIndex('finalized', 'finalized');
  },
  (db) => {
    // M8 (ADR-0022): один запис налаштувань під ключем SETTINGS_KEY, без keyPath — у Settings немає id.
    db.createObjectStore('settings');
  },
];

/** Ключ єдиного запису в сховищі `settings`. */
const SETTINGS_KEY = 'app';

export const DB_VERSION = MIGRATIONS.length;

/**
 * Діапазон складеного індексу `[songId, число]` для однієї пісні.
 * @param {string} songId
 */
const songRange = (songId) => IDBKeyRange.bound([songId, -Infinity], [songId, Infinity]);

/**
 * Recording ↔ рядок сховища. 0/1 лише тут: у портах і домені `finalized` — boolean.
 * @param {import('../../domain/records.js').Recording} recording
 */
const toRow = (recording) => ({ ...recording, finalized: recording.finalized ? 1 : 0 });
/**
 * @param {any} row
 * @returns {import('../../domain/records.js').Recording}
 */
const fromRow = (row) => ({ ...row, finalized: row.finalized === 1 });

/**
 * Що робити, коли БД відкрита в кількох вкладках (ADR-0022, п. 5):
 * - `onBlocked` — ця вкладка хоче новішу версію, а інша (стара, без обробника `versionchange`) тримає
 *   з'єднання. Відкриття чекає, доки ту вкладку закриють; щойно її закрито, проміс виконується сам;
 * - `onVersionChange` — інша вкладка відкриває новішу версію. Це з'єднання вже закрито, щоб не блокувати
 *   її оновлення, і ця вкладка більше не читає й не пише — лишається попросити перезавантажити сторінку;
 * - `closeWhenReady` — коли з'єднання можна закрити на `versionchange` (M13, ADR-0029): поки в цій вкладці
 *   йде запис гри, закриття обірвало б його (Record не записав би `finalized`). До того нова вкладка чекає
 *   (у неї — `onBlocked`), а ця працює далі. Без нього — закрити одразу.
 * @typedef {{ onBlocked?: () => void, onVersionChange?: () => void, closeWhenReady?: () => Promise<void> }} DatabaseEvents
 */

/**
 * Відкриває (і за потреби створює чи мігрує) БД.
 * @param {string} [name] інша назва — лише для тестів, щоб не чіпати справжніх даних
 * @param {DatabaseEvents} [events]
 * @returns {Promise<{ stores: import('../../ports/storage.js').RecordStores, close(): void }>}
 */
export async function openRecordStores(name = DB_NAME, events = {}) {
  /** Закриття вже заплановано: ще один versionchange (інша вкладка) не дає другого повідомлення. */
  let closing = false;
  const db = await openDB(name, DB_VERSION, {
    upgrade(database, oldVersion) {
      for (let version = oldVersion; version < DB_VERSION; version += 1) MIGRATIONS[version](database);
    },
    blocked() {
      events.onBlocked?.();
    },
    blocking() {
      if (closing) return;
      closing = true;
      const ready = events.closeWhenReady?.() ?? Promise.resolve();
      // Не дочекалися (збій очікування) — однаково закрити: інакше нова вкладка чекала б вічно.
      ready.catch(() => {}).then(() => {
        db.close();
        events.onVersionChange?.();
      });
    },
  });

  // Кожен метод — окремий об'єкт-функція: читач і записувач не мають спільних посилань (ADR-0018).
  /** @type {import('../../ports/storage.js').RecordStores} */
  const stores = {
    tabs: {
      reader: {
        get: (id) => db.get('tabs', id),
        findBySourceHash: (hash) => db.getFromIndex('tabs', 'sourceHash', hash),
      },
      writer: {
        put: async (tab) => {
          assertKeys('tabs', tab);
          await db.put('tabs', tab);
        },
      },
    },
    songs: {
      reader: {
        get: (id) => db.get('songs', id),
        list: () => db.getAll('songs'),
      },
      writer: {
        put: async (song) => {
          assertKeys('songs', song);
          await db.put('songs', song);
        },
      },
    },
    notes: {
      reader: {
        get: (id) => db.get('notes', id),
        listBySong: (songId) => db.getAllFromIndex('notes', 'songId', songId),
      },
      writer: {
        put: async (note) => {
          assertKeys('notes', note);
          await db.put('notes', note);
        },
        delete: (id) => db.delete('notes', id),
      },
    },
    sessions: {
      reader: {
        listBySong: (songId) => db.getAllFromIndex('sessions', 'songId_at', songRange(songId)),
        listAll: () => db.getAllFromIndex('sessions', 'at'),
      },
      writer: {
        // add, а не put: наявний id — ConstraintError, журнал лише доповнюється (ADR-0008).
        append: async (event) => {
          assertKeys('sessions', event);
          await db.add('sessions', event);
        },
      },
    },
    recordings: {
      reader: {
        get: async (id) => {
          const row = await db.get('recordings', id);
          return row === undefined ? undefined : fromRow(row);
        },
        listBySong: async (songId) =>
          (await db.getAllFromIndex('recordings', 'songId_startedAt', songRange(songId))).map(fromRow),
        listUnfinalized: async () => (await db.getAllFromIndex('recordings', 'finalized', 0)).map(fromRow),
      },
      writer: {
        put: async (recording) => {
          assertKeys('recordings', recording);
          await db.put('recordings', toRow(recording));
        },
        delete: (id) => db.delete('recordings', id),
      },
    },
    settings: {
      reader: { get: () => db.get('settings', SETTINGS_KEY) },
      writer: {
        put: async (settings) => {
          await db.put('settings', settings, SETTINGS_KEY);
        },
      },
    },
  };

  return { stores, close: () => db.close() };
}

/**
 * Видаляє БД цілком. Лише для тестів: застосунок дані не стирає.
 * @param {string} name
 */
export const deleteRecordStores = (name) => deleteDB(name);
