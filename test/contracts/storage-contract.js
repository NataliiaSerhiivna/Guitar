// Контракт портів сховищ (src/ports/storage.js, ADR-0018) як дані: список випадків `{ name, run }`.
// Кожен випадок отримує свіжі, порожні сховища. Запускають:
// - test/adapters/memory-stores.test.js — адаптери в пам'яті, Node;
// - e2e/storage.spec.js — IndexedDB і OPFS у Chrome.
// Модуль нічого не імпортує з Node і з src/, щоб працювати в браузері через dev-сервер Vite.
import { bytesOf, equal, rejects } from './check.js';

/** @typedef {import('../../src/ports/storage.js').RecordStores} RecordStores */
/** @typedef {import('../../src/ports/storage.js').FileStore} FileStore */

/**
 * @param {string} id
 * @param {string} sourceHash
 * @returns {import('../../src/domain/tab-schema.js').Tab}
 */
const tab = (id, sourceHash) => ({
  id,
  schemaVersion: 1,
  sourceHash,
  tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'],
  bars: [{ index: 1, events: [{ index: 0, notes: [{ string: 1, fret: 0, techniques: [] }] }] }],
});

/**
 * @param {string} id
 * @returns {import('../../src/domain/records.js').Song}
 */
const song = (id) => ({
  id,
  title: `Пісня ${id}`,
  artist: 'Виконавиця',
  status: 'learning',
  level: 42,
  tabId: `tab-${id}`,
  sourceFileId: `${id}.pdf`,
  createdAt: 1_700_000_000_000,
});

/**
 * @param {string} id
 * @param {string} songId
 * @returns {import('../../src/domain/records.js').FragmentNote}
 */
const note = (id, songId) => ({ id, songId, fromBar: 5, toBar: 8, text: 'повільніше' });

/**
 * @param {string} id
 * @param {string} songId
 * @param {number} at
 * @returns {import('../../src/domain/records.js').SessionEvent}
 */
const session = (id, songId, at) => ({
  id,
  songId,
  at,
  type: 'attempt-finished',
  durationMs: 60000,
  bpmPercent: 80,
  fromBar: 1,
  toBar: 4,
  accuracy: 0.9,
  mistakes: 2,
  problemBars: [3],
});

/**
 * @param {string} id
 * @param {string} songId
 * @param {number} startedAt
 * @param {boolean} finalized
 * @returns {import('../../src/domain/records.js').Recording}
 */
const recording = (id, songId, startedAt, finalized) => ({
  id,
  songId,
  startedAt,
  durationMs: 30_000,
  file: `${id}.webm`,
  finalized,
});

/** @param {{ id: string }[]} rows */
const ids = (rows) => rows.map((row) => row.id);

/** Методи запису кожного сховища: у читача їх не має бути (ADR-0018). */
const WRITER_METHODS = {
  tabs: ['put'],
  songs: ['put'],
  notes: ['put', 'delete'],
  sessions: ['append'],
  recordings: ['put', 'delete'],
  settings: ['put'],
};

/** Методи читання кожного сховища: у записувача їх не має бути. */
const READER_METHODS = {
  tabs: ['get', 'findBySourceHash'],
  songs: ['get', 'list'],
  notes: ['get', 'listBySong'],
  sessions: ['listBySong', 'listAll'],
  recordings: ['get', 'listBySong', 'listUnfinalized'],
  settings: ['get'],
};

/** @param {object} facet */
const methodsOf = (facet) => Object.keys(facet).sort();

/** @type {{ name: string, run: (stores: RecordStores) => Promise<void> }[]} */
export const RECORD_CASES = [
  {
    name: 'читач і записувач — окремі об\'єкти рівно з методами контракту (ADR-0018)',
    async run(stores) {
      for (const [store, methods] of Object.entries(WRITER_METHODS)) {
        const { reader, writer } = stores[/** @type {keyof RecordStores} */ (store)];
        equal(methodsOf(writer), [...methods].sort(), `${store}: методи записувача`);
        equal(methodsOf(reader), [...READER_METHODS[/** @type {keyof RecordStores} */ (store)]].sort(), `${store}: методи читача`);
      }
    },
  },
  {
    name: 'таб: збережене дорівнює прочитаному, чого немає — undefined',
    async run({ tabs }) {
      await tabs.writer.put(tab('t1', 'aa'));
      equal(await tabs.reader.get('t1'), tab('t1', 'aa'), 'get');
      equal(await tabs.reader.get('t2'), undefined, 'get неіснуючого');
    },
  },
  {
    name: 'таб: зберігається копія — зміна об\'єкта після put чи після get не змінює збереженого',
    async run({ tabs }) {
      const original = tab('t1', 'aa');
      await tabs.writer.put(original);
      original.bars[0].events[0].notes[0].fret = 7;
      const read = await tabs.reader.get('t1');
      if (!read) throw new Error('таб не знайдено');
      read.tuning[0] = 'D4';
      equal(await tabs.reader.get('t1'), tab('t1', 'aa'), 'після змін копій');
    },
  },
  {
    name: 'таб: пошук за sourceHash',
    async run({ tabs }) {
      await tabs.writer.put(tab('t1', 'aa'));
      await tabs.writer.put(tab('t2', 'bb'));
      equal((await tabs.reader.findBySourceHash('bb'))?.id, 't2', 'знайдено за хешем');
      equal(await tabs.reader.findBySourceHash('cc'), undefined, 'немає такого хешу');
    },
  },
  {
    name: 'таб: один оригінал — один таб (інший id з тим самим sourceHash — ConstraintError), той самий id замінюється',
    async run({ tabs }) {
      await tabs.writer.put(tab('t1', 'aa'));
      await rejects(() => tabs.writer.put(tab('t2', 'aa')), 'ConstraintError', 'другий таб з тим самим хешем');
      equal(await tabs.reader.get('t2'), undefined, 'другий таб не збережено');
      const replaced = { ...tab('t1', 'aa'), tempo: 90 };
      await tabs.writer.put(replaced);
      equal(await tabs.reader.get('t1'), replaced, 'заміна за id');
    },
  },
  {
    name: 'пісні: put замінює за id, list — за зростанням id',
    async run({ songs }) {
      await songs.writer.put(song('s2'));
      await songs.writer.put(song('s1'));
      await songs.writer.put({ ...song('s2'), status: 'learned' });
      equal(ids(await songs.reader.list()), ['s1', 's2'], 'порядок list');
      equal((await songs.reader.get('s2'))?.status, 'learned', 'замінено');
      equal(await songs.reader.get('s3'), undefined, 'get неіснуючої');
    },
  },
  {
    name: 'нотатки: listBySong лише своєї пісні за зростанням id, delete (і неіснуючої — без помилки)',
    async run({ notes }) {
      await notes.writer.put(note('n2', 's1'));
      await notes.writer.put(note('n1', 's1'));
      await notes.writer.put(note('n3', 's2'));
      equal(ids(await notes.reader.listBySong('s1')), ['n1', 'n2'], 'нотатки s1');
      await notes.writer.delete('n1');
      await notes.writer.delete('немає');
      equal(ids(await notes.reader.listBySong('s1')), ['n2'], 'після delete');
      equal(await notes.reader.get('n1'), undefined, 'видалена');
      equal(await notes.reader.listBySong('s9'), [], 'пісня без нотаток');
    },
  },
  {
    name: 'журнал: списки за часом, за однакового часу — за id',
    async run({ sessions }) {
      await sessions.writer.append(session('e3', 's1', 300));
      await sessions.writer.append(session('e2', 's2', 100));
      await sessions.writer.append(session('e1', 's1', 100));
      await sessions.writer.append(session('e0', 's1', 200));
      equal(ids(await sessions.reader.listAll()), ['e1', 'e2', 'e0', 'e3'], 'listAll');
      equal(ids(await sessions.reader.listBySong('s1')), ['e1', 'e0', 'e3'], 'listBySong');
      equal(await sessions.reader.listBySong('s9'), [], 'пісня без занять');
    },
  },
  {
    name: 'журнал: лише додавання — подія з наявним id відхиляється (ConstraintError) і не замінює стару',
    async run({ sessions }) {
      await sessions.writer.append(session('e1', 's1', 100));
      await rejects(
        () => sessions.writer.append({ ...session('e1', 's1', 100), accuracy: 0 }),
        'ConstraintError',
        'повторний id',
      );
      equal(await sessions.reader.listAll(), [session('e1', 's1', 100)], 'стара подія незмінна');
    },
  },
  {
    name: 'записи: finalized читається як boolean, listUnfinalized — незавершені за id',
    async run({ recordings }) {
      await recordings.writer.put(recording('r2', 's1', 200, false));
      await recordings.writer.put(recording('r1', 's1', 100, true));
      await recordings.writer.put(recording('r0', 's2', 300, false));
      equal(await recordings.reader.get('r1'), recording('r1', 's1', 100, true), 'завершений');
      equal(await recordings.reader.get('r2'), recording('r2', 's1', 200, false), 'незавершений');
      equal(ids(await recordings.reader.listUnfinalized()), ['r0', 'r2'], 'listUnfinalized');
      await recordings.writer.put(recording('r2', 's1', 200, true));
      equal(ids(await recordings.reader.listUnfinalized()), ['r0'], 'після завершення r2');
    },
  },
  {
    name: 'запис без ключа чи з ключем не того типу — DataError у кожному записувачі, нічого не збережено',
    async run(stores) {
      /** Поламані записи для кожного записувача: без id і з полями індексів не того типу. */
      const broken = [
        ['tabs.put', () => stores.tabs.writer.put(/** @type {any} */ ({ ...tab('t1', 'aa'), id: undefined }))],
        ['tabs.put без sourceHash', () => stores.tabs.writer.put(/** @type {any} */ ({ ...tab('t1', 'aa'), sourceHash: undefined }))],
        ['songs.put', () => stores.songs.writer.put(/** @type {any} */ ({ ...song('s1'), id: 1 }))],
        ['notes.put без songId', () => stores.notes.writer.put(/** @type {any} */ ({ ...note('n1', 's1'), songId: undefined }))],
        ['sessions.append без id', () => stores.sessions.writer.append(/** @type {any} */ ({ ...session('e1', 's1', 1), id: undefined }))],
        ['sessions.append з at-рядком', () => stores.sessions.writer.append(/** @type {any} */ ({ ...session('e1', 's1', 1), at: '2026-12-01' }))],
        ['sessions.append без at', () => stores.sessions.writer.append(/** @type {any} */ ({ ...session('e1', 's1', 1), at: undefined }))],
        ['recordings.put з startedAt NaN', () => stores.recordings.writer.put({ ...recording('r1', 's1', 1, false), startedAt: NaN })],
        ['recordings.put без finalized', () => stores.recordings.writer.put(/** @type {any} */ ({ ...recording('r1', 's1', 1, false), finalized: undefined }))],
      ];
      for (const [label, action] of /** @type {[string, () => Promise<void>][]} */ (broken)) {
        await rejects(action, 'DataError', label);
      }
      equal(await stores.songs.reader.list(), [], 'пісень немає');
      equal(await stores.sessions.reader.listAll(), [], 'подій немає');
      equal(await stores.recordings.reader.listUnfinalized(), [], 'записів немає');
      equal(await stores.tabs.reader.findBySourceHash('aa'), undefined, 'табів немає');
      equal(await stores.notes.reader.listBySong('s1'), [], 'нотаток немає');
    },
  },
  {
    name: 'записи: listBySong за startedAt, delete',
    async run({ recordings }) {
      await recordings.writer.put(recording('r1', 's1', 300, true));
      await recordings.writer.put(recording('r2', 's1', 100, true));
      await recordings.writer.put(recording('r3', 's2', 200, true));
      equal(ids(await recordings.reader.listBySong('s1')), ['r2', 'r1'], 'listBySong');
      await recordings.writer.delete('r2');
      await recordings.writer.delete('немає');
      equal(ids(await recordings.reader.listBySong('s1')), ['r1'], 'після delete');
    },
  },
  {
    name: 'налаштування: нічого не збережено — undefined; put повністю замінює; зберігається копія (ADR-0022)',
    async run({ settings }) {
      equal(await settings.reader.get(), undefined, 'порожнє сховище');
      const value = /** @type {import('../../src/domain/settings.js').Settings} */ ({ a4: 442, tuningId: 'drop-d' });
      await settings.writer.put(value);
      value.a4 = 1;
      const read = await settings.reader.get();
      equal(read, { a4: 442, tuningId: 'drop-d' }, 'після put');
      if (read) read.a4 = 2;
      equal(await settings.reader.get(), { a4: 442, tuningId: 'drop-d' }, 'зміна прочитаного не змінює збереженого');
      await settings.writer.put({ a4: 440, tuningId: 'standard' });
      equal(await settings.reader.get(), { a4: 440, tuningId: 'standard' }, 'другий put замінює');
    },
  },
];

/** @type {{ name: string, run: (files: FileStore) => Promise<void> }[]} */
export const FILE_CASES = [
  {
    name: 'файли: читач і записувач — окремі об\'єкти рівно з методами контракту (ADR-0018)',
    async run({ reader, writer }) {
      equal(methodsOf(reader), ['exists', 'list', 'read'], 'методи читача');
      equal(methodsOf(writer), ['append', 'delete', 'write'], 'методи записувача');
    },
  },
  {
    name: 'файли: write → read ті самі байти, чого немає — undefined',
    async run({ reader, writer }) {
      await writer.write('a.pdf', new Uint8Array([1, 2, 3]));
      equal(await bytesOf(await reader.read('a.pdf')), [1, 2, 3], 'read');
      equal(await reader.exists('a.pdf'), true, 'exists');
      equal(await reader.read('b.pdf'), undefined, 'read неіснуючого');
      equal(await reader.exists('b.pdf'), false, 'exists неіснуючого');
    },
  },
  {
    name: 'файли: write повністю перезаписує (коротший вміст не лишає хвоста), Blob теж приймається',
    async run({ reader, writer }) {
      await writer.write('a.pdf', new Uint8Array([1, 2, 3, 4]));
      await writer.write('a.pdf', new Blob([new Uint8Array([9])]));
      equal(await bytesOf(await reader.read('a.pdf')), [9], 'після перезапису');
    },
  },
  {
    name: 'файли: зміна масиву після write не змінює файлу',
    async run({ reader, writer }) {
      const bytes = new Uint8Array([1, 2]);
      await writer.write('a.pdf', bytes);
      bytes[0] = 7;
      equal(await bytesOf(await reader.read('a.pdf')), [1, 2], 'вміст файлу');
    },
  },
  {
    name: 'файли: append створює файл і дописує; кожна частина у файлі одразу після виконання промісу (M12)',
    async run({ reader, writer }) {
      await writer.append('r.webm', new Uint8Array([1, 2]));
      equal(await bytesOf(await reader.read('r.webm')), [1, 2], 'після першої частини');
      await writer.append('r.webm', new Blob([new Uint8Array([3])]));
      equal(await bytesOf(await reader.read('r.webm')), [1, 2, 3], 'після другої частини');
      await writer.append('r.webm', new Uint8Array([4, 5]));
      equal(await bytesOf(await reader.read('r.webm')), [1, 2, 3, 4, 5], 'після третьої частини');
    },
  },
  {
    name: 'файли: append без await на один файл — усі частини збережено в порядку викликів (M12)',
    async run({ reader, writer }) {
      await writer.write('r.webm', new Uint8Array([0]));
      // Як ondataavailable у MediaRecorder: наступна частина приходить, поки попередня ще пишеться.
      await Promise.all([1, 2, 3, 4, 5].map((byte) => writer.append('r.webm', new Uint8Array([byte]))));
      equal(await bytesOf(await reader.read('r.webm')), [0, 1, 2, 3, 4, 5], 'усі частини в порядку');
    },
  },
  {
    name: 'файли: read повертає знімок — після write і append другий read бачить нове, перший результат не змінився',
    async run({ reader, writer }) {
      await writer.write('a.webm', new Uint8Array([1, 2]));
      const first = await reader.read('a.webm');
      await writer.write('a.webm', new Uint8Array([3]));
      await writer.append('a.webm', new Uint8Array([4]));
      equal(await bytesOf(await reader.read('a.webm')), [3, 4], 'другий read');
      equal(await bytesOf(first), [1, 2], 'перший результат');
      const beforeDelete = await reader.read('a.webm');
      await writer.delete('a.webm');
      equal(await bytesOf(beforeDelete), [3, 4], 'результат read після delete файлу');
    },
  },
  {
    name: 'файли: list за зростанням імен, delete (і неіснуючого — без помилки)',
    async run({ reader, writer }) {
      await writer.write('b.pdf', new Uint8Array([1]));
      await writer.write('a.pdf', new Uint8Array([2]));
      equal(await reader.list(), ['a.pdf', 'b.pdf'], 'list');
      await writer.delete('a.pdf');
      await writer.delete('немає.pdf');
      equal(await reader.list(), ['b.pdf'], 'після delete');
      equal(await reader.read('a.pdf'), undefined, 'видалений');
    },
  },
  {
    name: 'файли: ім\'я зі шляхом, порожнє, «.» чи «..» — TypeError у кожному методі',
    async run({ reader, writer }) {
      const bytes = new Uint8Array([1]);
      for (const name of ['', '.', '..', 'a/b.pdf', 'a\\b.pdf']) {
        await rejects(() => reader.read(name), 'TypeError', `read ${name}`);
        await rejects(() => reader.exists(name), 'TypeError', `exists ${name}`);
        await rejects(() => writer.write(name, bytes), 'TypeError', `write ${name}`);
        await rejects(() => writer.append(name, bytes), 'TypeError', `append ${name}`);
        await rejects(() => writer.delete(name), 'TypeError', `delete ${name}`);
      }
      equal(await reader.list(), [], 'нічого не створено');
    },
  },
];
