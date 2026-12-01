// ManageSongs і чисті функції selectSongs, noteFieldErrors (spec F1, F3–F5) на адаптерах у пам'яті.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createMemoryStores } from '../../src/adapters/memory/memory-stores.js';
import {
  createManageSongs,
  MAX_NOTE_LENGTH,
  noteFieldErrors,
  NoteFieldsError,
  selectSongs,
  SONG_STATUSES,
  songFieldErrors,
  SongFieldsError,
} from '../../src/app/manage-songs.js';

/** Публічна фікстура: такти 1–4. @type {import('../../src/domain/tab-schema.js').Tab} */
const TAB = JSON.parse(readFileSync(new URL('../fixtures/tabs/the-last-of-us-bars-1-4.json', import.meta.url), 'utf8'));

function setup() {
  const records = createMemoryStores();
  let n = 0;
  const manageSongs = createManageSongs({
    songs: records.songs,
    notes: records.notes,
    tabs: records.tabs.reader,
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

// ---- Правило 11: «прочитати → змінити → записати» по черзі ----
// Обидва тести падають, якщо в createManageSongs прибрати чергу (serialized): другий виклик
// читає ту саму стару копію і затирає зміну першого (перевірено мутацією).

test('update: дві одночасні зміни однієї пісні не губляться (правило 11)', async () => {
  const { records, manageSongs } = setup();
  const added = await manageSongs.add({ title: 'A', artist: '', status: 'imported', sourceFileId: 'h.pdf' });
  await Promise.all([manageSongs.update(added.id, { status: 'learning' }), manageSongs.update(added.id, { title: 'Б' })]);
  const stored = await records.songs.reader.get(added.id);
  assert.equal(stored?.status, 'learning');
  assert.equal(stored?.title, 'Б');
});

test('updateNote: дві одночасні зміни однієї нотатки не губляться (правило 11)', async () => {
  const { records, manageSongs } = await withTab();
  const note = await manageSongs.addNote({ songId: 'song-1', fromBar: 1, toBar: 2, text: 'вступ' });
  await Promise.all([manageSongs.updateNote(note.id, { text: 'повільно' }), manageSongs.updateNote(note.id, { toBar: 4 })]);
  assert.deepEqual(await records.notes.reader.get(note.id), { ...note, text: 'повільно', toBar: 4 });
});

test('черга: помилка одного запису не зупиняє наступні', async () => {
  const { manageSongs } = await withTab();
  const [bad, good] = await Promise.allSettled([
    manageSongs.updateNote('nope', { text: 'x' }),
    manageSongs.addNote({ songId: 'song-1', fromBar: 1, toBar: 1, text: 'ok' }),
  ]);
  assert.equal(bad.status, 'rejected');
  assert.equal(good.status, 'fulfilled');
});

// ---- Нотатки (F5) і екран пісні (F3) ----

/** Пісня song-1 з табом The Last of Us (такти 1–4). */
async function withTab() {
  const env = setup();
  await env.records.tabs.writer.put(TAB);
  await env.manageSongs.add({ title: 'The Last of Us', artist: '', status: 'learning', level: 20, tabId: TAB.id, sourceFileId: 'h.pdf' });
  return env;
}

test('noteFieldErrors: такти з табу, порядок, текст — усі помилки разом', () => {
  const bars = new Set([1, 2, 3, 4]);
  assert.deepEqual(noteFieldErrors({ fromBar: 1, toBar: 4, text: 'ок' }, bars), []);
  assert.deepEqual(noteFieldErrors({ fromBar: 0, toBar: 5, text: '  ' }, bars).map((e) => e.field), ['fromBar', 'toBar', 'text']);
  assert.deepEqual(noteFieldErrors({ fromBar: 3, toBar: 2, text: 'x' }, bars).map((e) => e.field), ['toBar']);
  assert.deepEqual(noteFieldErrors({ fromBar: 1.5, toBar: 2, text: 'x' }, bars).map((e) => e.field), ['fromBar']);
  assert.deepEqual(noteFieldErrors({ fromBar: 1, toBar: 1, text: 'я'.repeat(MAX_NOTE_LENGTH + 1) }, bars).map((e) => e.field), ['text']);
});

test('addNote: id дає сервіс, текст обрізається, нотатка в сховищі', async () => {
  const { records, manageSongs } = await withTab();
  const note = await manageSongs.addNote({ songId: 'song-1', fromBar: 2, toBar: 3, text: '  глушити бас ' });
  assert.deepEqual(note, { id: 'song-2', songId: 'song-1', fromBar: 2, toBar: 3, text: 'глушити бас' });
  assert.deepEqual(await records.notes.reader.get(note.id), note);
});

test('addNote: такту немає в табі — NoteFieldsError, нічого не записано', async () => {
  const { records, manageSongs } = await withTab();
  await assert.rejects(manageSongs.addNote({ songId: 'song-1', fromBar: 3, toBar: 9, text: 'x' }), (/** @type {NoteFieldsError} */ e) => {
    assert.ok(e instanceof NoteFieldsError);
    assert.deepEqual(e.errors.map((x) => x.field), ['toBar']);
    return true;
  });
  assert.deepEqual(await records.notes.reader.listBySong('song-1'), []);
});

test('addNote: пісні немає — RangeError; вкладення без табу — NoteFieldsError', async () => {
  const { manageSongs } = setup();
  await assert.rejects(manageSongs.addNote({ songId: 'nope', fromBar: 1, toBar: 1, text: 'x' }), RangeError);
  const attachment = await manageSongs.add({ title: 'Рушник', artist: '', status: 'imported', sourceFileId: 'r.pdf' });
  await assert.rejects(manageSongs.addNote({ songId: attachment.id, fromBar: 1, toBar: 1, text: 'x' }), NoteFieldsError);
});

test('updateNote: змінює лише передані поля і перевіряє результат разом зі старими', async () => {
  const { records, manageSongs } = await withTab();
  const note = await manageSongs.addNote({ songId: 'song-1', fromBar: 2, toBar: 3, text: 'a' });
  assert.deepEqual(await manageSongs.updateNote(note.id, { text: ' b ' }), { ...note, text: 'b' });
  // fromBar 4 > збереженого toBar 3 — помилка, хоч toBar не передано.
  await assert.rejects(manageSongs.updateNote(note.id, { fromBar: 4 }), NoteFieldsError);
  assert.deepEqual(await records.notes.reader.get(note.id), { ...note, text: 'b' });
  await assert.rejects(manageSongs.updateNote('nope', { text: 'x' }), RangeError);
});

test('deleteNote: нотатки більше немає; неіснуюча — не помилка', async () => {
  const { records, manageSongs } = await withTab();
  const note = await manageSongs.addNote({ songId: 'song-1', fromBar: 1, toBar: 1, text: 'a' });
  await manageSongs.deleteNote(note.id);
  assert.equal(await records.notes.reader.get(note.id), undefined);
  await manageSongs.deleteNote(note.id);
});

test('openSong: пісня, таб і нотатки за порядком тактів; вкладення — без табу; немає — RangeError', async () => {
  const { manageSongs } = await withTab();
  const late = await manageSongs.addNote({ songId: 'song-1', fromBar: 3, toBar: 4, text: 'кінець' });
  const early = await manageSongs.addNote({ songId: 'song-1', fromBar: 1, toBar: 2, text: 'початок' });
  const opened = await manageSongs.openSong('song-1');
  assert.equal(opened.song.title, 'The Last of Us');
  assert.equal(opened.tab?.bars.length, 4);
  assert.deepEqual(opened.notes.map((n) => n.id), [early.id, late.id]);
  assert.deepEqual((await manageSongs.listNotes('song-1')).map((n) => n.id), [early.id, late.id]);

  const attachment = await manageSongs.add({ title: 'Рушник', artist: '', status: 'imported', sourceFileId: 'r.pdf' });
  const opened2 = await manageSongs.openSong(attachment.id);
  assert.equal(opened2.tab, undefined);
  assert.deepEqual(opened2.notes, []);
  await assert.rejects(manageSongs.openSong('nope'), RangeError);
});
