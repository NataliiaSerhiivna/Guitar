// Тест під'єднання (ADR-0018, plan.md «Знахідки» M5, M6): кожного записувача отримує рівно один сервіс —
// власник із таблиці «Сховища» в docs/architecture.md. Таблицю тест читає з документа,
// тож якщо документ і код розійдуться, тест упаде. Ловиться і чужий записувач, і забутий (власник без нього).
// Записувачі сховищ, чиїх сервісів ще немає, не має отримати ніхто. Журнал (`sessions`) з M11 має власника —
// Practice (ADR-0026); обидва сховища записів з M12 — Record (ADR-0028).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createMemoryFileStore, createMemoryStores } from '../../src/adapters/memory/memory-stores.js';
import { compose, FACTORIES } from '../../src/app/compose.js';

/**
 * Рядки таблиці «Сховища»: «де» → власник.
 * @returns {{ where: string, owner: string }[]}
 */
function ownersFromArchitecture() {
  const md = readFileSync(new URL('../../docs/architecture.md', import.meta.url), 'utf8');
  const section = md.split('## Сховища')[1].split('\n## ')[0];
  return section
    .split('\n')
    .filter((line) => line.startsWith('|') && !line.startsWith('|---') && !line.startsWith('| Дані'))
    .map((line) => line.split('|').map((cell) => cell.trim()))
    .map((cells) => ({ where: cells[2], owner: cells[4] }));
}

/**
 * Записувачі середовища за місцем із колонки «Де»: IndexedDB `name` або OPFS `/folder/…`.
 * @param {import('../../src/app/compose.js').Environment} env
 * @param {string} where
 */
function writerAt(env, where) {
  const idb = where.match(/^IndexedDB `(\w+)`/);
  if (idb) return /** @type {Record<string, { writer: object }>} */ (/** @type {unknown} */ (env.records))[idb[1]]?.writer;
  const opfs = where.match(/^OPFS `\/(\w+)\//);
  if (opfs) return /** @type {Record<string, { writer: object }>} */ (env.files)[opfs[1]]?.writer;
  throw new Error(`Невідоме місце в таблиці «Сховища»: ${where}`);
}

/**
 * Усі об'єкти, досяжні з залежностей сервісу (крім інших сервісів — їх фабрики-шпигуни повертають порожніми).
 * @param {unknown} value
 * @param {Set<unknown>} [seen]
 */
function reachable(value, seen = new Set()) {
  if (value === null || typeof value !== 'object' || seen.has(value)) return seen;
  seen.add(value);
  for (const child of Object.values(value)) reachable(child, seen);
  return seen;
}

function environment() {
  return {
    records: createMemoryStores(),
    files: { sources: createMemoryFileStore(), recordings: createMemoryFileStore() },
    tabSources: { pdf: { parse: async () => ({ kind: /** @type {const} */ ('unreadable'), message: '' }) } },
    validator: { validate: () => ({ ok: /** @type {const} */ (false), errors: [] }) },
    pitchStream: { start: async () => ({ stop: async () => {} }) },
    recorder: { open: async () => ({ record: () => ({ stop: async () => {} }), close: () => {} }) },
    locks: { hold: async () => () => {}, isHeld: async () => false, heldWithPrefix: async () => [], released: async () => {} },
    audioClock: { currentTime: () => 0, click: () => {}, resume: async () => {}, silence: () => {} },
    waker: { every: () => () => {} },
    hasher: { sha256: async () => '' },
    clock: { now: () => 0 },
    calendar: { dayOf: () => '2026-12-01' },
    ids: { newId: () => 'id' },
    logger: { warn: () => {} },
    updater: { activate: async () => {}, reload: () => {} },
    persistence: { persisted: async () => false, persist: async () => false },
    timer: { after: async () => {} },
  };
}

/** Збирає сервіси фабриками-шпигунами: запам'ятовує залежності кожного сервісу за назвою. */
function spyCompose() {
  const env = environment();
  /** @type {Record<string, unknown>} */
  const deps = {};
  const spies = Object.fromEntries(
    Object.keys(FACTORIES).map((name) => [name, (/** @type {unknown} */ d) => ((deps[name] = d), {})]),
  );
  compose(env, /** @type {any} */ (spies));
  return { env, deps };
}

const OWNERS = ownersFromArchitecture();

test('таблиця «Сховища» прочитана: є власники ImportTab і ManageSongs', () => {
  const owners = OWNERS.map((r) => r.owner);
  assert.ok(owners.includes('ImportTab') && owners.includes('ManageSongs'), JSON.stringify(OWNERS));
  assert.ok(OWNERS.length >= 7);
});

for (const { where, owner } of OWNERS) {
  test(`${where}: записувача отримує рівно ${owner} (або ніхто, поки сервісу немає)`, (t) => {
    const { env, deps } = spyCompose();
    if (where.includes('з\'явиться')) return t.skip('сховища ще немає');
    const writer = writerAt(env, where);
    assert.ok(writer, `у середовищі немає записувача для ${where}`);
    const holders = Object.entries(deps)
      .filter(([, d]) => reachable(d).has(writer))
      .map(([name]) => name);
    // Рівно власник, якщо його сервіс уже є; інакше — ніхто.
    const expected = Object.hasOwn(FACTORIES, owner) ? [owner] : [];
    assert.deepEqual(holders, expected, `записувача ${where} отримали: ${holders}; має бути: ${expected}`);
  });
}

test('справжнє збирання дає сервіси ImportTab, ManageSongs, ManageSettings, Tuner, Listen, Metronome, Practice і Progress', () => {
  const services = compose(environment());
  assert.equal(typeof services.listen.start, 'function');
  assert.equal(typeof services.metronome.start, 'function');
  assert.equal(typeof services.practice.listen, 'function');
  assert.equal(typeof services.progress.journal, 'function');
  assert.equal(typeof services.importTab.prepare, 'function');
  assert.equal(typeof services.manageSongs.list, 'function');
  assert.equal(typeof services.manageSettings.update, 'function');
  assert.equal(typeof services.tuner.start, 'function');
});

test('settings: записувача отримує саме ManageSettings, тюнер — лише читача (ADR-0022)', () => {
  const { env, deps } = spyCompose();
  assert.ok(reachable(deps.ManageSettings).has(env.records.settings.writer));
  assert.ok(!reachable(deps.Tuner).has(env.records.settings.writer));
  assert.ok(reachable(deps.Tuner).has(env.records.settings.reader));
});

test('Listen: лише читач налаштувань, жодного записувача (M10, ADR-0025)', () => {
  const { env, deps } = spyCompose();
  const reach = reachable(deps.Listen);
  assert.ok(reach.has(env.records.settings.reader));
  for (const store of Object.values(env.records)) assert.ok(!reach.has(store.writer));
});

test('ManageSongs: записувачі пісень і нотаток, таби — лише читач (M7)', () => {
  const { env, deps } = spyCompose();
  const reach = reachable(deps.ManageSongs);
  assert.ok(reach.has(env.records.songs.writer) && reach.has(env.records.notes.writer));
  assert.ok(reach.has(env.records.tabs.reader));
  assert.ok(!reach.has(env.records.tabs.writer));
});

test('журнал: записувач — лише Practice; Progress — читачі журналу й пісень; Listen — без записувачів (M11, ADR-0026)', () => {
  const { env, deps } = spyCompose();
  const practice = reachable(deps.Practice);
  assert.ok(practice.has(env.records.sessions.writer));
  for (const [name, store] of Object.entries(env.records)) {
    if (name !== 'sessions') assert.ok(!practice.has(store.writer), `Practice отримав записувача ${name}`);
  }
  const progress = reachable(deps.Progress);
  assert.ok(progress.has(env.records.sessions.reader) && progress.has(env.records.songs.reader));
  for (const store of Object.values(env.records)) assert.ok(!progress.has(store.writer));
  assert.ok(!reachable(deps.Listen).has(env.records.sessions.writer));
});

test('Metronome: жодного сховища, лише годинник аудіо й будильник (M9, ADR-0027)', () => {
  const { env, deps } = spyCompose();
  const reach = reachable(deps.Metronome);
  assert.ok(reach.has(env.audioClock) && reach.has(env.waker));
  for (const store of Object.values(env.records)) assert.ok(!reach.has(store.writer) && !reach.has(store.reader));
});
