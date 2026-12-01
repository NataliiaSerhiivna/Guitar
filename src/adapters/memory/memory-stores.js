// Адаптери сховищ у пам'яті (ADR-0018): ті самі порти, що й IndexedDB/OPFS, для тестів сервісів у Node.
// Поведінку тримає спільний контракт test/contracts/: копії на запис і читання (structuredClone,
// як структуроване клонування IndexedDB), той самий порядок списків, ті самі відмови.
import { assertFileName, assertKeys, constraintError, toBlob } from '../storage-rules.js';

/** @param {unknown} a @param {unknown} b */
const compare = (a, b) => (/** @type {any} */ (a) < /** @type {any} */ (b) ? -1 : /** @type {any} */ (a) > /** @type {any} */ (b) ? 1 : 0);

/**
 * Таблиця записів з ключем `id`.
 * @template {{ id: string }} T
 * @param {keyof typeof import('../storage-rules.js').KEY_FIELDS} store назва сховища: за нею перевіряються ключові поля
 * @param {{ unique?: (keyof T)[] }} [options] поля з унікальним значенням (як унікальний індекс IndexedDB)
 */
function createTable(store, { unique = [] } = {}) {
  /** @type {Map<string, T>} */
  const rows = new Map();

  /** @param {T} value */
  function assertUnique(value) {
    for (const field of unique) {
      for (const row of rows.values()) {
        if (row.id !== value.id && row[field] === value[field]) {
          throw constraintError(`Значення ${String(field)} вже є в іншого запису`);
        }
      }
    }
  }

  return {
    /** @param {string} id */
    get: (id) => (rows.has(id) ? structuredClone(rows.get(id)) : undefined),
    /** @param {T} value */
    put(value) {
      assertKeys(store, value);
      const copy = structuredClone(value);
      assertUnique(copy);
      rows.set(copy.id, copy);
    },
    /** @param {T} value */
    add(value) {
      assertKeys(store, value);
      if (rows.has(value.id)) throw constraintError(`Запис ${value.id} вже є`);
      this.put(value);
    },
    /** @param {string} id */
    delete: (id) => void rows.delete(id),
    /**
     * Копії записів, що підходять під `filter`, у порядку полів `orderBy`.
     * @param {(row: T) => boolean} filter
     * @param {(keyof T)[]} orderBy
     */
    select(filter, orderBy) {
      const found = [...rows.values()].filter(filter);
      found.sort((a, b) => {
        for (const field of orderBy) {
          const order = compare(a[field], b[field]);
          if (order !== 0) return order;
        }
        return 0;
      });
      return found.map((row) => structuredClone(row));
    },
  };
}

/** @returns {import('../../ports/storage.js').RecordStores} */
export function createMemoryStores() {
  /** @type {ReturnType<typeof createTable<import('../../domain/tab-schema.js').Tab>>} */
  const tabs = createTable('tabs', { unique: ['sourceHash'] });
  /** @type {ReturnType<typeof createTable<import('../../domain/records.js').Song>>} */
  const songs = createTable('songs');
  /** @type {ReturnType<typeof createTable<import('../../domain/records.js').FragmentNote>>} */
  const notes = createTable('notes');
  /** @type {ReturnType<typeof createTable<import('../../domain/records.js').SessionEvent>>} */
  const sessions = createTable('sessions');
  /** @type {ReturnType<typeof createTable<import('../../domain/records.js').Recording>>} */
  const recordings = createTable('recordings');
  const all = () => true;
  /** @type {import('../../domain/settings.js').Settings | undefined} */
  let settings;

  return {
    tabs: {
      reader: {
        get: async (id) => tabs.get(id),
        findBySourceHash: async (hash) => tabs.select((t) => t.sourceHash === hash, ['id'])[0],
      },
      writer: { put: async (tab) => tabs.put(tab) },
    },
    songs: {
      reader: {
        get: async (id) => songs.get(id),
        list: async () => songs.select(all, ['id']),
      },
      writer: { put: async (song) => songs.put(song) },
    },
    notes: {
      reader: {
        get: async (id) => notes.get(id),
        listBySong: async (songId) => notes.select((n) => n.songId === songId, ['id']),
      },
      writer: {
        put: async (note) => notes.put(note),
        delete: async (id) => notes.delete(id),
      },
    },
    sessions: {
      reader: {
        listBySong: async (songId) => sessions.select((e) => e.songId === songId, ['at', 'id']),
        listAll: async () => sessions.select(all, ['at', 'id']),
      },
      writer: { append: async (event) => sessions.add(event) },
    },
    recordings: {
      reader: {
        get: async (id) => recordings.get(id),
        listBySong: async (songId) => recordings.select((r) => r.songId === songId, ['startedAt', 'id']),
        listUnfinalized: async () => recordings.select((r) => !r.finalized, ['id']),
      },
      writer: {
        put: async (recording) => recordings.put(recording),
        delete: async (id) => recordings.delete(id),
      },
    },
    settings: {
      reader: { get: async () => structuredClone(settings) },
      writer: {
        put: async (value) => {
          settings = structuredClone(value);
        },
      },
    },
  };
}

/**
 * Папка файлів у пам'яті (як одна папка OPFS).
 * @returns {import('../../ports/storage.js').FileStore}
 */
export function createMemoryFileStore() {
  /** @type {Map<string, Blob>} */
  const files = new Map();

  return {
    reader: {
      async read(name) {
        assertFileName(name);
        return files.get(name);
      },
      async exists(name) {
        assertFileName(name);
        return files.has(name);
      },
      list: async () => [...files.keys()].sort(compare),
    },
    writer: {
      async write(name, data) {
        assertFileName(name);
        files.set(name, toBlob(data));
      },
      async append(name, chunk) {
        assertFileName(name);
        const part = toBlob(chunk);
        const old = files.get(name);
        files.set(name, old ? new Blob([old, part]) : part);
      },
      async delete(name) {
        assertFileName(name);
        files.delete(name);
      },
    },
  };
}
