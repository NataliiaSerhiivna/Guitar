// ImportTab на адаптерах у пам'яті, справжньому валідаторі (ajv) і справжньому хеші (WebCrypto).
// Парсер підмінено: він повертає наперед заданий результат порту TabSource. Справжній PdfTabParser —
// у test/adapters/pdf-tab-parser.test.js і в e2e/import.spec.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createMemoryFileStore, createMemoryStores } from '../../src/adapters/memory/memory-stores.js';
import { createAjvTabValidator } from '../../src/adapters/ajv-tab-validator.js';
import { createWebCryptoHasher } from '../../src/adapters/system.js';
import { createManageSongs } from '../../src/app/manage-songs.js';
import { createImportTab, extensionOf, titleFromFileName } from '../../src/app/import-tab.js';
import { computeDifficulty } from '../../src/domain/difficulty.js';

const FIXTURE = JSON.parse(readFileSync(new URL('../fixtures/tabs/the-last-of-us-bars-1-4.json', import.meta.url), 'utf8'));
/** Що видає парсер: без id, sourceHash і розміру (розмір парсер не витягує, «Знахідки» M4). */
const PARSED = structuredClone(FIXTURE);
for (const key of ['id', 'sourceHash', 'timeSignature']) delete PARSED[key];

const BYTES = new TextEncoder().encode('%PDF-1.7 the last of us');
const HASH = createHash('sha256').update(BYTES).digest('hex');

/**
 * @param {{ parse?: import('../../src/ports/tab-source.js').ParseResult, songsWriter?: (put: Function) => Function, tabsWriter?: (put: Function) => Function }} [options]
 */
function setup({ parse = { kind: 'tab', tab: structuredClone(PARSED), warnings: [] }, songsWriter, tabsWriter } = {}) {
  const records = createMemoryStores();
  const sources = createMemoryFileStore();
  let n = 0;
  const songs = songsWriter ? { ...records.songs, writer: { put: songsWriter(records.songs.writer.put) } } : records.songs;
  const tabs = tabsWriter ? { ...records.tabs, writer: { put: tabsWriter(records.tabs.writer.put) } } : records.tabs;
  const manageSongs = createManageSongs({ songs: /** @type {any} */ (songs), clock: { now: () => 5 }, ids: { newId: () => `song-${++n}` } });
  const parser = { parse: async () => structuredClone(parse) };
  const importTab = createImportTab({
    sources: { pdf: parser },
    validator: createAjvTabValidator(),
    tabs: /** @type {any} */ (tabs),
    files: sources,
    hasher: createWebCryptoHasher(),
    manageSongs,
  });
  return { records, sources, manageSongs, importTab };
}

/** @param {Awaited<ReturnType<ReturnType<typeof createImportTab>['prepare']>>} result */
function draftOf(result) {
  assert.ok(result.kind === 'tab' || result.kind === 'attachment', `чернетка, а не ${result.kind}`);
  return /** @type {import('../../src/app/import-tab.js').ImportDraft} */ (result);
}

const ANSWERS = /** @type {import('../../src/app/import-tab.js').ImportAnswers} */ ({ title: 'The Last of Us', artist: 'Santaolalla', status: 'learning', timeSignature: [4, 4] });

test('extensionOf, titleFromFileName', () => {
  assert.equal(extensionOf('Мовчати.PDF'), 'pdf');
  assert.equal(extensionOf('.hidden'), '');
  assert.equal(extensionOf('noext'), '');
  assert.equal(titleFromFileName('Adam - Повільно.pdf'), 'Adam - Повільно');
});

test('prepare: таб → чернетка з id = sourceHash, розмір 4/4 за замовчуванням, нічого не записано', async () => {
  const { records, sources, importTab } = setup();
  const draft = draftOf(await importTab.prepare({ name: 'The-Last-of-Us.pdf', bytes: BYTES }));
  assert.equal(draft.kind, 'tab');
  assert.equal(draft.sourceHash, HASH);
  assert.equal(draft.sourceFileId, `${HASH}.pdf`);
  assert.equal(draft.raw?.id, HASH);
  assert.equal(draft.raw?.sourceHash, HASH);
  assert.equal(draft.barCount, 4);
  assert.deepEqual(draft.errors, []);
  assert.deepEqual(draft.defaults, { title: 'The-Last-of-Us', artist: '', status: 'imported', timeSignature: [4, 4] });
  assert.equal(draft.existing, undefined);
  assert.deepEqual(await sources.reader.list(), []);
  assert.deepEqual(await records.songs.reader.list(), []);
  assert.equal(await records.tabs.reader.get(HASH), undefined);
});

test('confirm: оригінал в /sources, таб із розміром, пісня з рівнем і власним id', async () => {
  const { records, sources, importTab } = setup();
  const draft = draftOf(await importTab.prepare({ name: 'tlou.pdf', bytes: BYTES }));
  const result = await importTab.confirm(draft, ANSWERS);
  assert.ok(result.ok);
  const tab = await records.tabs.reader.get(HASH);
  assert.deepEqual(tab?.timeSignature, [4, 4]);
  assert.deepEqual(await sources.reader.list(), [`${HASH}.pdf`]);
  assert.deepEqual(new Uint8Array(await (await sources.reader.read(`${HASH}.pdf`))?.arrayBuffer() ?? []), BYTES);
  const song = result.song;
  assert.notEqual(song.id, HASH);
  assert.equal(song.tabId, HASH);
  assert.equal(song.level, computeDifficulty(/** @type {any} */ (tab)).level);
  assert.equal(computeDifficulty(/** @type {any} */ (tab)).assumedTimeSignature, false);
  assert.deepEqual(await records.songs.reader.list(), [song]);
  assert.equal(result.replaced, false);
});

test('розмір з екрана перевірки потрапляє в таб до обчислення складності (6/8 ≠ 4/4)', async () => {
  const four = setup();
  const six = setup();
  const r4 = await four.importTab.confirm(draftOf(await four.importTab.prepare({ name: 'a.pdf', bytes: BYTES })), ANSWERS);
  const r6 = await six.importTab.confirm(draftOf(await six.importTab.prepare({ name: 'a.pdf', bytes: BYTES })), { ...ANSWERS, timeSignature: [6, 8] });
  assert.ok(r4.ok && r6.ok);
  assert.deepEqual((await six.records.tabs.reader.get(HASH))?.timeSignature, [6, 8]);
  assert.notEqual(r4.song.level, r6.song.level);
});

test('неправильний розмір з екрана перевірки — invalid-tab, нічого не записано', async () => {
  const { records, sources, importTab } = setup();
  const draft = draftOf(await importTab.prepare({ name: 'a.pdf', bytes: BYTES }));
  const result = await importTab.confirm(draft, { ...ANSWERS, timeSignature: [4, 3] });
  assert.equal(result.ok, false);
  assert.equal(!result.ok && result.reason, 'invalid-tab');
  assert.deepEqual(await sources.reader.list(), []);
  assert.deepEqual(await records.songs.reader.list(), []);
});

test('PDF без табу → вкладення: файл збережено, пісня без рівня й tabId, табу немає', async () => {
  const { records, sources, importTab } = setup({ parse: { kind: 'not-a-tab', message: 'Табу немає.' } });
  const draft = draftOf(await importTab.prepare({ name: 'Рушник.pdf', bytes: BYTES }));
  assert.equal(draft.kind, 'attachment');
  assert.equal(draft.message, 'Табу немає.');
  assert.equal(draft.defaults.timeSignature, undefined);
  const result = await importTab.confirm(draft, { title: 'Рушник', artist: '', status: 'learning' });
  assert.ok(result.ok);
  assert.equal('level' in result.song, false);
  assert.equal('tabId' in result.song, false);
  assert.deepEqual(await sources.reader.list(), [`${HASH}.pdf`]);
  assert.equal(await records.tabs.reader.findBySourceHash(HASH), undefined);
});

test('нечитабельний файл і непідтримуване розширення — нічого не записано', async () => {
  const { records, sources, importTab } = setup({ parse: { kind: 'unreadable', message: 'PDF не вдалося прочитати' } });
  assert.equal((await importTab.prepare({ name: 'a.pdf', bytes: BYTES })).kind, 'unreadable');
  const unsupported = await importTab.prepare({ name: 'a.txt', bytes: BYTES });
  assert.equal(unsupported.kind, 'unsupported');
  assert.match(/** @type {{ message: string }} */ (unsupported).message, /pdf/);
  assert.deepEqual(importTab.extensions, ['pdf']);
  assert.deepEqual(await sources.reader.list(), []);
  assert.deepEqual(await records.songs.reader.list(), []);
});

test('систематично кривий таб — помилки згруповано, зберегти не можна', async () => {
  const broken = structuredClone(PARSED);
  for (const bar of broken.bars) for (const e of bar.events) for (const note of e.notes) note.string = 0;
  const { records, importTab } = setup({ parse: { kind: 'tab', tab: broken, warnings: [] } });
  const draft = draftOf(await importTab.prepare({ name: 'a.pdf', bytes: BYTES }));
  const notes = PARSED.bars.flatMap((/** @type {any} */ b) => b.events.flatMap((/** @type {any} */ e) => e.notes)).length;
  assert.equal(draft.errors.length, 1);
  assert.equal(draft.errors[0].count, notes);
  const result = await importTab.confirm(draft, ANSWERS);
  assert.equal(!result.ok && result.reason, 'invalid-tab');
  assert.equal(await records.tabs.reader.get(HASH), undefined);
});

test('попередження парсера згруповано за кодом', async () => {
  const warnings = [3, 5, 9].map((bar) => ({ code: 'bar-number-mismatch', bar, message: `Такт ${bar}` }));
  const { importTab } = setup({ parse: { kind: 'tab', tab: structuredClone(PARSED), warnings } });
  const draft = draftOf(await importTab.prepare({ name: 'a.pdf', bytes: BYTES }));
  assert.deepEqual(draft.warnings.map((g) => [g.key, g.count]), [['bar-number-mismatch', 3]]);
});

test('порожня назва — invalid-fields, нічого не записано', async () => {
  const { sources, importTab } = setup();
  const draft = draftOf(await importTab.prepare({ name: 'a.pdf', bytes: BYTES }));
  const result = await importTab.confirm(draft, { ...ANSWERS, title: '  ' });
  assert.equal(!result.ok && result.reason, 'invalid-fields');
  assert.deepEqual(await sources.reader.list(), []);
});

test('повторний імпорт: питання «замінити?», без згоди нічого не змінено', async () => {
  const { records, manageSongs, importTab } = setup();
  const first = await importTab.confirm(draftOf(await importTab.prepare({ name: 'a.pdf', bytes: BYTES })), { ...ANSWERS, timeSignature: [6, 8] });
  assert.ok(first.ok);
  await manageSongs.update(first.song.id, { status: 'learned', title: 'Виправлена назва' });
  const before = await records.songs.reader.list();

  const again = draftOf(await importTab.prepare({ name: 'інша назва файлу.pdf', bytes: BYTES }));
  assert.deepEqual(again.existing, { songId: first.song.id, title: 'Виправлена назва', artist: 'Santaolalla' });
  // Виправлення з першого імпорту — значення за замовчуванням, а не назва файлу і 4/4.
  assert.deepEqual(again.defaults, { title: 'Виправлена назва', artist: 'Santaolalla', status: 'learned', timeSignature: [6, 8] });

  const refused = await importTab.confirm(again, again.defaults);
  assert.equal(!refused.ok && refused.reason, 'already-imported');
  assert.deepEqual(await records.songs.reader.list(), before);
});

test('повторний імпорт зі згодою: та сама пісня (id, дата), таб замінено, нової пісні немає', async () => {
  const { records, importTab } = setup();
  const first = await importTab.confirm(draftOf(await importTab.prepare({ name: 'a.pdf', bytes: BYTES })), ANSWERS);
  assert.ok(first.ok);
  const again = draftOf(await importTab.prepare({ name: 'a.pdf', bytes: BYTES }));
  const replaced = await importTab.confirm(again, { ...again.defaults, timeSignature: [3, 4], replace: true });
  assert.ok(replaced.ok);
  assert.equal(replaced.replaced, true);
  assert.equal(replaced.song.id, first.song.id);
  assert.equal(replaced.song.createdAt, first.song.createdAt);
  assert.deepEqual((await records.tabs.reader.get(HASH))?.timeSignature, [3, 4]);
  assert.equal((await records.songs.reader.list()).length, 1);
});

test('падіння між табом і піснею: лишається таб без пісні, повторний імпорт без питання доробляє', async () => {
  let fail = true;
  const { records, sources, importTab } = setup({
    songsWriter: (put) => async (/** @type {any} */ song) => {
      if (fail) throw new Error('вкладку закрито');
      return put(song);
    },
  });
  await assert.rejects(importTab.confirm(draftOf(await importTab.prepare({ name: 'a.pdf', bytes: BYTES })), ANSWERS), /вкладку закрито/);
  assert.deepEqual(await sources.reader.list(), [`${HASH}.pdf`]);
  assert.ok(await records.tabs.reader.get(HASH));
  assert.deepEqual(await records.songs.reader.list(), []);

  fail = false;
  const again = draftOf(await importTab.prepare({ name: 'a.pdf', bytes: BYTES }));
  assert.equal(again.existing, undefined);
  const result = await importTab.confirm(again, ANSWERS);
  assert.ok(result.ok);
  assert.equal((await records.songs.reader.list()).length, 1);
});

test('падіння між файлом і табом: лишається лише оригінал, пісні без табу немає', async () => {
  const { records, sources, importTab } = setup({
    tabsWriter: () => async () => {
      throw new Error('квота');
    },
  });
  await assert.rejects(importTab.confirm(draftOf(await importTab.prepare({ name: 'a.pdf', bytes: BYTES })), ANSWERS), /квота/);
  assert.deepEqual(await sources.reader.list(), [`${HASH}.pdf`]);
  assert.deepEqual(await records.songs.reader.list(), []);
});

test('новий імпорт — статус «завантажено» за замовчуванням, пісня зберігається з ним', async () => {
  const { importTab } = setup();
  const draft = draftOf(await importTab.prepare({ name: 'a.pdf', bytes: BYTES }));
  assert.equal(draft.defaults.status, 'imported');
  const result = await importTab.confirm(draft, draft.defaults);
  assert.ok(result.ok);
  assert.equal(result.song.status, 'imported');
});

test('два одночасні confirm того самого файлу (подвійний клік) — одна пісня, другий отримує already-imported', async () => {
  const { records, importTab } = setup();
  const draft = draftOf(await importTab.prepare({ name: 'a.pdf', bytes: BYTES }));
  const [first, second] = await Promise.all([importTab.confirm(draft, ANSWERS), importTab.confirm(draft, ANSWERS)]);
  assert.ok(first.ok);
  assert.equal(!second.ok && second.reason, 'already-imported');
  assert.equal((await records.songs.reader.list()).length, 1);
});

test('черга confirm не застрягає після винятку: наступний виклик виконується', async () => {
  let fail = true;
  const { records, importTab } = setup({
    songsWriter: (put) => async (/** @type {any} */ song) => {
      if (fail) throw new Error('збій');
      return put(song);
    },
  });
  const draft = draftOf(await importTab.prepare({ name: 'a.pdf', bytes: BYTES }));
  await assert.rejects(importTab.confirm(draft, ANSWERS), /збій/);
  fail = false;
  assert.ok((await importTab.confirm(draft, ANSWERS)).ok);
  assert.equal((await records.songs.reader.list()).length, 1);
});
