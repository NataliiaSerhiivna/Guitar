// ManageSongs і чиста функція selectSongs (spec F1, F4) на адаптерах у пам'яті.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStores } from '../../src/adapters/memory/memory-stores.js';
import { createManageSongs, selectSongs, SONG_STATUSES, songFieldErrors, SongFieldsError } from '../../src/app/manage-songs.js';

function setup() {
  const records = createMemoryStores();
  let n = 0;
  const manageSongs = createManageSongs({
    songs: records.songs,
    clock: { now: () => 1000 },
    ids: { newId: () => `song-${++n}` },
  });
  return { records, manageSongs };
}

/** @param {Partial<import('../../src/domain/records.js').Song>} fields */
const song = (fields) => ({ id: 'x', title: 'T', artist: '', status: 'learning', sourceFileId: 'f.pdf', createdAt: 0, ...fields });

test('add: id і createdAt дає сервіс, назва й виконавець обрізаються, пісня в сховищі', async () => {
  const { records, manageSongs } = setup();
  const added = await manageSongs.add({ title: '  Мовчати ', artist: ' Skofka ', status: 'learning', level: 40, tabId: 'h', sourceFileId: 'h.pdf' });
  assert.deepEqual(added, { id: 'song-1', title: 'Мовчати', artist: 'Skofka', status: 'learning', level: 40, tabId: 'h', sourceFileId: 'h.pdf', createdAt: 1000 });
  assert.deepEqual(await records.songs.reader.get('song-1'), added);
});

test('add: вкладення — без level і tabId (поля відсутні, а не undefined)', async () => {
  const { manageSongs } = setup();
  const added = await manageSongs.add({ title: 'Рушник', artist: '', status: 'learning', sourceFileId: 'h.pdf' });
  assert.equal('level' in added, false);
  assert.equal('tabId' in added, false);
});

test('add: усі помилки полів разом, нічого не записано', async () => {
  const { records, manageSongs } = setup();
  await assert.rejects(
    manageSongs.add({ title: ' ', artist: '', status: /** @type {any} */ ('done'), level: 0, sourceFileId: 'h.pdf' }),
    (/** @type {SongFieldsError} */ e) => {
      assert.ok(e instanceof SongFieldsError);
      assert.deepEqual(e.errors.map((x) => x.field), ['title', 'status', 'level']);
      return true;
    },
  );
  assert.deepEqual(await records.songs.reader.list(), []);
});

test('songFieldErrors: перевіряє лише передані поля', () => {
  assert.deepEqual(songFieldErrors({ status: 'learned' }), []);
  assert.deepEqual(songFieldErrors({ title: 'a'.repeat(201) }).map((e) => e.field), ['title']);
  assert.deepEqual(songFieldErrors({ level: 50.5 }).map((e) => e.field), ['level']);
});

test('update: статус змінюється, решта лишається; level: undefined прибирає рівень', async () => {
  const { records, manageSongs } = setup();
  const added = await manageSongs.add({ title: 'A', artist: 'B', status: 'learning', level: 30, tabId: 't', sourceFileId: 'h.pdf' });
  await manageSongs.update(added.id, { status: 'learned' });
  assert.deepEqual(await records.songs.reader.get(added.id), { ...added, status: 'learned' });
  await manageSongs.update(added.id, { level: undefined });
  assert.equal('level' in /** @type {object} */ (await records.songs.reader.get(added.id)), false);
});

test('update: неіснуюча пісня — RangeError; неправильний статус — SongFieldsError', async () => {
  const { manageSongs } = setup();
  await assert.rejects(manageSongs.update('nope', { status: 'learned' }), RangeError);
  const added = await manageSongs.add({ title: 'A', artist: '', status: 'learning', sourceFileId: 'h.pdf' });
  await assert.rejects(manageSongs.update(added.id, { status: /** @type {any} */ ('x') }), SongFieldsError);
});

test('findBySourceFile: за іменем оригіналу', async () => {
  const { manageSongs } = setup();
  const added = await manageSongs.add({ title: 'A', artist: '', status: 'learning', sourceFileId: 'abc.pdf' });
  assert.equal((await manageSongs.findBySourceFile('abc.pdf'))?.id, added.id);
  assert.equal(await manageSongs.findBySourceFile('zzz.pdf'), undefined);
});

const LIBRARY = [
  song({ id: '1', title: 'Мовчати', artist: 'Скофка', status: 'learning', level: 35, createdAt: 3 }),
  song({ id: '2', title: 'Гарно так', artist: 'Антитіла', status: 'learned', level: 60, createdAt: 1 }),
  song({ id: '3', title: 'Пісня про рушник', artist: '', status: 'imported', createdAt: 2 }),
  song({ id: '4', title: 'Adam — Повільно', artist: 'Adam', status: 'learned', level: 20, createdAt: 4 }),
];
const ids = (/** @type {{ id: string }[]} */ xs) => xs.map((s) => s.id);

test('selectSongs: пошук без урахування регістру — і в назві, і у виконавця', () => {
  assert.deepEqual(ids(selectSongs(LIBRARY, { query: 'МОВЧ' })), ['1']);
  assert.deepEqual(ids(selectSongs(LIBRARY, { query: 'антитіла' })), ['2']);
  assert.deepEqual(ids(selectSongs(LIBRARY, { query: '  ' })).length, 4);
});

test('selectSongs: фільтр за статусом', () => {
  assert.deepEqual(ids(selectSongs(LIBRARY, { status: 'learned', sort: 'title' })), ['2', '4']);
  assert.deepEqual(ids(selectSongs(LIBRARY, { status: 'imported', query: 'п' })), ['3']);
  assert.deepEqual(ids(selectSongs(LIBRARY, { status: 'learning' })), ['1']);
});

test('selectSongs: за рівнем — від легших, вкладення (без рівня) у кінці', () => {
  assert.deepEqual(ids(selectSongs(LIBRARY, { sort: 'level' })), ['4', '1', '2', '3']);
});

test('selectSongs: за назвою (колація uk: кирилиця перед латиницею), за датою — новіші першими; вхід не змінюється', () => {
  const before = ids(LIBRARY);
  assert.deepEqual(ids(selectSongs(LIBRARY, { sort: 'title' })), ['2', '1', '3', '4']);
  assert.deepEqual(ids(selectSongs(LIBRARY, { sort: 'added' })), ['4', '1', '3', '2']);
  assert.deepEqual(ids(LIBRARY), before);
});

test('selectSongs: невідоме сортування — RangeError', () => {
  assert.throws(() => selectSongs(LIBRARY, { sort: /** @type {any} */ ('random') }), RangeError);
  assert.throws(() => selectSongs(LIBRARY, { sort: /** @type {any} */ ('constructor') }), RangeError);
});

test('статуси в порядку завантажено → вчу зараз → вивчено; «imported» приймається', async () => {
  assert.deepEqual(SONG_STATUSES, ['imported', 'learning', 'learned']);
  assert.deepEqual(songFieldErrors({ status: 'imported' }), []);
  const { manageSongs } = setup();
  const added = await manageSongs.add({ title: 'A', artist: '', status: 'imported', sourceFileId: 'h.pdf' });
  assert.equal((await manageSongs.update(added.id, { status: 'learning' })).status, 'learning');
});
