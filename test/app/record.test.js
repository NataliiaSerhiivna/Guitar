// Сервіс Record (M12, ADR-0028): запис частинами, відновлення, список, видалення. Адаптери в пам'яті,
// фейковий мікрофон (тест сам віддає частини) і годинник. «Закрити вкладку» — покинути сервіс без «Стоп»
// і створити новий на тих самих сховищах (нова вкладка має свої позначки «живий»).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryFileStore, createMemoryStores } from '../../src/adapters/memory/memory-stores.js';
import { createMemoryLocks } from '../../src/adapters/memory/memory-locks.js';
import { createRecord } from '../../src/app/record.js';

const T0 = Date.UTC(2026, 11, 2, 10);
const LOCK = (/** @type {string} */ id) => `guitar-diary:recording:${id}`;
const tick = () => new Promise((r) => setTimeout(r, 0));

/**
 * Фейковий мікрофон (порт Recorder): `open` — дозвіл (можна притримати `gate`), `emit` віддає частину,
 * `end` — мікрофон від'єднано, `stop` віддає ще одну частину (як MediaRecorder на `stop`).
 * @param {{ deny?: boolean, finalChunk?: boolean, gate?: Promise<void> }} [options]
 */
function fakeRecorder({ deny = false, finalChunk = true, gate } = {}) {
  /** @type {((chunk: Blob) => void) | null} */
  let sink = null;
  /** @type {((error: Error) => void) | null} */
  let endSink = null;
  const recorder = {
    opens: 0,
    records: 0,
    closes: 0,
    async open() {
      recorder.opens += 1;
      await (gate ?? tick());
      if (deny) throw Object.assign(new Error('denied'), { name: 'NotAllowedError' });
      let closed = false;
      return {
        close() {
          if (closed) return;
          closed = true;
          recorder.closes += 1;
        },
        /** @param {(chunk: Blob) => void} onChunk @param {(error: Error) => void} onEnd */
        record(onChunk, onEnd) {
          recorder.records += 1;
          sink = onChunk;
          endSink = onEnd;
          let stopped = false;
          return {
            async stop() {
              if (stopped) return;
              stopped = true;
              if (finalChunk) onChunk(new Blob(['|end']));
              sink = null;
              endSink = null;
            },
          };
        },
      };
    },
    /** @param {string} text */
    emit: (text) => sink?.(new Blob([text])),
    /** @param {Error} error */
    end: (error) => endSink?.(error),
  };
  return recorder;
}

/**
 * @param {{
 *   stores?: ReturnType<typeof createMemoryStores>,
 *   files?: ReturnType<typeof createMemoryFileStore>,
 *   locks?: import('../../src/ports/recorder.js').LiveLocks,
 *   recorder?: ReturnType<typeof fakeRecorder>,
 *   appendDelay?: (n: number) => number,
 *   failDurationPut?: boolean,
 * }} [options]
 */
function setup({ stores = createMemoryStores(), files = createMemoryFileStore(), locks = createMemoryLocks(), recorder = fakeRecorder(), appendDelay, failDurationPut = false } = {}) {
  let now = T0;
  let id = 0;
  let appends = 0;
  /** @type {{ put: import('../../src/domain/records.js').Recording[], warn: unknown[] }} */
  const calls = { put: [], warn: [] };
  const recordings = {
    reader: stores.recordings.reader,
    writer: {
      /** @param {import('../../src/domain/records.js').Recording} r */
      put: async (r) => {
        calls.put.push({ ...r });
        // Збій IndexedDB саме на оновленні тривалості посеред запису (не на старті й не на «Стоп»).
        if (failDurationPut && !r.finalized && r.durationMs > 0) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
        return stores.recordings.writer.put(r);
      },
      /** @param {string} rid */
      delete: (rid) => stores.recordings.writer.delete(rid),
    },
  };
  const fileStore = appendDelay
    ? {
        reader: files.reader,
        writer: {
          ...files.writer,
          /** @param {string} name @param {Blob} chunk */
          async append(name, chunk) {
            await new Promise((r) => setTimeout(r, appendDelay(appends++)));
            return files.writer.append(name, chunk);
          },
        },
      }
    : files;
  const record = createRecord({
    recordings,
    files: fileStore,
    recorder,
    locks,
    clock: { now: () => now },
    ids: { newId: () => `r${++id}` },
    calendar: { dayOf: (at) => new Date(at).toISOString().slice(0, 10) },
    logger: { warn: (_message, error) => void calls.warn.push(error) },
  });
  return {
    record,
    stores,
    files,
    recorder,
    calls,
    /** @param {number} ms */
    advance: (ms) => void (now += ms),
    /** @param {string} name */
    text: async (name) => (await files.reader.read(name))?.text(),
  };
}

/**
 * Результат автостопу (`onEnded`) або помилка, якщо його не було за `ms`: без автостопу тест не зависає.
 * @returns {{ onEnded: (r: import('../../src/app/record.js').RecordResult) => void, ended: (ms?: number) => Promise<import('../../src/app/record.js').RecordResult> }}
 */
function endedProbe() {
  /** @type {(r: any) => void} */
  let resolve = () => {};
  const promise = new Promise((r) => (resolve = r));
  return {
    onEnded: (r) => resolve(r),
    ended: (ms = 300) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error('onEnded не викликано')), ms))]),
  };
}

test('запис частинами: файл = частини підряд, тривалість оновлюється з кожною частиною, «Стоп» завершує', async () => {
  const s = setup();
  const { id } = await s.record.start('song');
  assert.equal((await s.stores.recordings.reader.get(id))?.finalized, false, 'метадані є ще до першої частини');
  s.advance(1000);
  s.recorder.emit('a');
  s.advance(1000);
  s.recorder.emit('b');
  await tick();
  await tick();
  assert.equal((await s.stores.recordings.reader.get(id))?.durationMs, 2000);
  s.advance(500);
  const result = await s.record.stop();
  assert.equal(result?.error, undefined);
  assert.deepEqual(result?.recording, { id, songId: 'song', startedAt: T0, durationMs: 2500, file: `${id}.webm`, finalized: true });
  assert.equal(await s.text(`${id}.webm`), 'ab|end');
  assert.equal(s.record.activeId(), null);
});

test('частини дописуються по порядку, навіть якщо попередня ще пишеться (правило 11)', async () => {
  // Перша частина пишеться найдовше: без ланцюжка частин вона лягла б у файл останньою.
  const s = setup({ appendDelay: (n) => [30, 10, 1, 1][n] ?? 1 });
  const { id } = await s.record.start('song');
  s.recorder.emit('1');
  s.recorder.emit('2');
  s.recorder.emit('3');
  await s.record.stop();
  assert.equal(await s.text(`${id}.webm`), '123|end');
});

test('два одночасні старти: другий — InvalidStateError і відпускає свій мікрофон, записує один, метаданих одні (правило 11)', async () => {
  const s = setup();
  const results = await Promise.allSettled([s.record.start('song'), s.record.start('song')]);
  assert.equal(results[0].status, 'fulfilled');
  assert.equal(results[1].status, 'rejected');
  assert.equal(/** @type {PromiseRejectedResult} */ (results[1]).reason.name, 'InvalidStateError');
  assert.equal(s.recorder.records, 1);
  assert.equal(s.recorder.closes, 1, 'мікрофон другого старту вимкнено');
  assert.equal((await s.stores.recordings.reader.listBySong('song')).length, 1);
});

test('дві одночасні зупинки — один результат і одне завершення', async () => {
  const s = setup();
  await s.record.start('song');
  s.recorder.emit('a');
  const [a, b] = await Promise.all([s.record.stop(), s.record.stop()]);
  assert.equal(a, b);
  assert.equal(s.calls.put.filter((r) => r.finalized).length, 1);
  assert.equal(await s.record.stop(), null, 'зупинка без запису — null');
});

test('мікрофон заборонено: помилка порту, метаданих і позначки не лишається, новий старт можливий', async () => {
  const locks = createMemoryLocks();
  const s = setup({ locks, recorder: fakeRecorder({ deny: true }) });
  await assert.rejects(s.record.start('song'), { name: 'NotAllowedError' });
  assert.deepEqual(await s.stores.recordings.reader.listUnfinalized(), []);
  assert.equal(await locks.isHeld(LOCK('r1')), false);
  await assert.rejects(s.record.start('song'), { name: 'NotAllowedError' }, 'черга не застрягла');
});

test('зупинка без жодної частини: метадані прибрано, результат без запису', async () => {
  const s = setup({ recorder: fakeRecorder({ finalChunk: false }) });
  const { id } = await s.record.start('song');
  const result = await s.record.stop();
  assert.equal(result?.recording, null);
  assert.equal(await s.stores.recordings.reader.get(id), undefined);
});

test('збій дописування: запис зупиняється одразу (onEnded), збережене до збою завершено, мікрофон вимкнено', async () => {
  const files = createMemoryFileStore();
  const s = setup({ files });
  const probe = endedProbe();
  const { id } = await s.record.start('song', { onEnded: probe.onEnded });
  s.advance(1000);
  s.recorder.emit('a');
  await tick();
  const append = files.writer.append;
  files.writer.append = async () => {
    throw Object.assign(new Error('quota'), { name: 'QuotaExceededError' });
  };
  s.advance(1000);
  s.recorder.emit('b');
  // Без «Стоп»: сервіс сам зупиняє запис і повідомляє.
  const result = await probe.ended();
  files.writer.append = append;
  assert.equal(/** @type {Error} */ (result.error)?.name, 'QuotaExceededError');
  assert.deepEqual(result.recording, { id, songId: 'song', startedAt: T0, durationMs: 1000, file: `${id}.webm`, finalized: true });
  assert.equal(await s.text(`${id}.webm`), 'a', 'після пропущеної частини файл далі не відтворився б');
  assert.equal(s.record.activeId(), null);
  s.recorder.emit('c');
  assert.equal(await s.text(`${id}.webm`), 'a', 'мікрофон вимкнено — нових частин немає');
  assert.equal(await s.record.stop(), null);
});

test('мікрофон від\'єднано (ended): той самий «Стоп» — остання частина дописана, запис завершено, причина в onEnded', async () => {
  const s = setup();
  const probe = endedProbe();
  const { id } = await s.record.start('song', { onEnded: probe.onEnded });
  s.recorder.emit('a');
  s.recorder.end(Object.assign(new Error('unplugged'), { name: 'NotReadableError' }));
  const result = await probe.ended();
  assert.equal(/** @type {Error} */ (result.error)?.name, 'NotReadableError');
  assert.equal(result.recording?.finalized, true);
  assert.equal(await s.text(`${id}.webm`), 'a|end');
  assert.equal(s.record.activeId(), null);
});

test('збій оновлення тривалості не зупиняє звук: частини дописуються далі, збій — у журнал, «Стоп» завершує', async () => {
  const s = setup({ failDurationPut: true });
  const { id } = await s.record.start('song');
  s.advance(1000);
  s.recorder.emit('a');
  s.advance(1000);
  s.recorder.emit('b');
  s.advance(1000);
  const result = await s.record.stop();
  assert.equal(result?.error, undefined);
  assert.equal(result?.recording?.durationMs, 3000);
  assert.equal(await s.text(`${id}.webm`), 'ab|end');
  assert.equal(s.calls.warn.length, 3, 'кожен збій тривалості записано в журнал');
});

test('поки браузер питає дозвіл на мікрофон, список і видалення не чекають (дозвіл — до черги)', async () => {
  /** @type {() => void} */
  let allow = () => {};
  const gate = new Promise((r) => (allow = () => r(undefined)));
  const s = setup({ recorder: fakeRecorder({ gate }) });
  const starting = s.record.start('song');
  const listed = await Promise.race([s.record.list('song').then(() => 'list'), new Promise((r) => setTimeout(() => r('timeout'), 100))]);
  assert.equal(listed, 'list');
  allow();
  await starting;
  assert.notEqual(s.record.activeId(), null);
});

test('позначка «живий» не взялася (тайм-аут): старт відхилено, мікрофон вимкнено, метаданих немає, черга працює', async () => {
  const locks = {
    hold: async () => {
      throw Object.assign(new Error('timeout'), { name: 'TimeoutError' });
    },
    isHeld: async () => false,
  };
  const s = setup({ locks });
  await assert.rejects(s.record.start('song'), { name: 'TimeoutError' });
  assert.equal(s.recorder.closes, 1);
  assert.equal(s.recorder.records, 0);
  assert.deepEqual(await s.stores.recordings.reader.listUnfinalized(), []);
  assert.deepEqual(await s.record.list('song'), []);
});

test('відновлення: порожній файл (закрили посеред першої частини) — метадані й файл видалено, у списку нічого', async () => {
  const stores = createMemoryStores();
  const files = createMemoryFileStore();
  await stores.recordings.writer.put({ id: 'e', songId: 'song', startedAt: T0, durationMs: 0, file: 'e.webm', finalized: false });
  await files.writer.write('e.webm', new Uint8Array(0));
  const s = setup({ stores, files });
  assert.deepEqual(await s.record.recover(), { finalized: 0, discarded: 1, orphans: 0 });
  assert.equal(await stores.recordings.reader.get('e'), undefined);
  assert.deepEqual(await files.reader.list(), []);
});

test('закрили вкладку посеред запису → нова вкладка відновлює: завершено, «відновлено», тривалість останньої частини', async () => {
  const stores = createMemoryStores();
  const files = createMemoryFileStore();
  const first = setup({ stores, files });
  const { id } = await first.record.start('song');
  first.advance(1000);
  first.recorder.emit('a');
  first.advance(1000);
  first.recorder.emit('b');
  await tick();
  await tick();
  // Вкладку закрито: «Стоп» не викликано, позначки першої вкладки браузер відпустив (нові locks).
  const second = setup({ stores, files });
  assert.deepEqual(await second.record.recover(), { finalized: 1, discarded: 0, orphans: 0 });
  const [day] = await second.record.list('song');
  assert.deepEqual(day.recordings, [{ id, songId: 'song', startedAt: T0, durationMs: 2000, file: `${id}.webm`, finalized: true, recovered: true }]);
  assert.equal(await second.text(`${id}.webm`), 'ab');
});

test('закрили до першої частини → метадані без файлу видалено; файл без метаданих (обірване видалення) видалено', async () => {
  const stores = createMemoryStores();
  const files = createMemoryFileStore();
  await stores.recordings.writer.put({ id: 'early', songId: 'song', startedAt: T0, durationMs: 0, file: 'early.webm', finalized: false });
  await stores.recordings.writer.put({ id: 'done', songId: 'song', startedAt: T0, durationMs: 9, file: 'done.webm', finalized: true });
  await files.writer.write('done.webm', new Uint8Array([1]));
  await files.writer.write('gone.webm', new Uint8Array([1]));
  const s = setup({ stores, files });
  assert.deepEqual(await s.record.recover(), { finalized: 0, discarded: 1, orphans: 1 });
  assert.equal(await stores.recordings.reader.get('early'), undefined);
  assert.deepEqual(await files.reader.list(), ['done.webm']);
  assert.equal((await stores.recordings.reader.get('done'))?.recovered, undefined, 'завершений запис не чіпається');
});

test('запис, живий в іншій вкладці, відновлення не чіпає; після закриття тієї вкладки — відновлює', async () => {
  const stores = createMemoryStores();
  const files = createMemoryFileStore();
  await stores.recordings.writer.put({ id: 'live', songId: 'song', startedAt: T0, durationMs: 1000, file: 'live.webm', finalized: false });
  await files.writer.append('live.webm', new Uint8Array([1]));
  const locks = createMemoryLocks({ others: [LOCK('live')] });
  const s = setup({ stores, files, locks });
  assert.deepEqual(await s.record.recover(), { finalized: 0, discarded: 0, orphans: 0 });
  assert.equal((await stores.recordings.reader.get('live'))?.finalized, false);
  assert.deepEqual(await files.reader.list(), ['live.webm'], 'файл живого запису — не сирота');
  locks.release(LOCK('live'));
  assert.deepEqual(await s.record.recover(), { finalized: 1, discarded: 0, orphans: 0 });
});

test('інша вкладка натиснула «Стоп» між списком і перевіркою позначки — її завершення не перезаписується', async () => {
  const stores = createMemoryStores();
  const files = createMemoryFileStore();
  const live = { id: 'x', songId: 'song', startedAt: T0, durationMs: 1000, file: 'x.webm', finalized: false };
  await stores.recordings.writer.put(live);
  await files.writer.append('x.webm', new Uint8Array([1]));
  const locks = {
    hold: async () => () => {},
    // Поки ми перевіряємо позначку, інша вкладка завершує запис і відпускає її.
    isHeld: async () => {
      await stores.recordings.writer.put({ ...live, durationMs: 4321, finalized: true });
      return false;
    },
  };
  const s = setup({ stores, files, locks });
  assert.deepEqual(await s.record.recover(), { finalized: 0, discarded: 0, orphans: 0 });
  assert.deepEqual(await stores.recordings.reader.get('x'), { ...live, durationMs: 4321, finalized: true });
});

test('відновлення під час власного запису не чіпає його; позначку відпущено лише після завершення', async () => {
  const locks = createMemoryLocks();
  const s = setup({ locks });
  const { id } = await s.record.start('song');
  s.recorder.emit('a');
  assert.equal(await locks.isHeld(LOCK(id)), true);
  assert.deepEqual(await s.record.recover(), { finalized: 0, discarded: 0, orphans: 0 });
  await s.record.stop();
  assert.equal(await locks.isHeld(LOCK(id)), false);
  assert.equal((await s.stores.recordings.reader.get(id))?.recovered, undefined);
});

test('видалення: зникає зі списку й з OPFS; поточний запис видалити не можна', async () => {
  const s = setup();
  const { id } = await s.record.start('song');
  s.recorder.emit('a');
  await assert.rejects(s.record.delete(id), { name: 'InvalidStateError' });
  await s.record.stop();
  assert.deepEqual((await s.record.audio(id))?.type, 'audio/webm');
  await s.record.delete(id);
  assert.deepEqual(await s.record.list('song'), []);
  assert.deepEqual(await s.files.reader.list(), []);
  assert.equal(await s.record.audio(id), undefined);
});

test('видалення й відновлення одночасно: видалений запис не воскресає (правило 11)', async () => {
  const stores = createMemoryStores();
  const files = createMemoryFileStore();
  await stores.recordings.writer.put({ id: 'a', songId: 'song', startedAt: T0, durationMs: 1000, file: 'a.webm', finalized: false });
  await files.writer.append('a.webm', new Uint8Array([1]));
  // Читання повертає знімок і відповідає повільно: без черги видалення встигло б між читанням і завершенням.
  const get = stores.recordings.reader.get;
  stores.recordings.reader.get = async (id) => {
    const value = await get(id);
    await new Promise((r) => setTimeout(r, 20));
    return value;
  };
  const s = setup({ stores, files });
  await Promise.all([s.record.recover(), tick().then(() => s.record.delete('a'))]);
  assert.equal(await stores.recordings.reader.get('a'), undefined);
  assert.deepEqual(await files.reader.list(), []);
});

test('список: лише завершені, за днями, найновіші першими; чекає розпочатої зупинки', async () => {
  const s = setup();
  await s.record.start('song');
  s.recorder.emit('a');
  assert.deepEqual(await s.record.list('song'), [], 'запис, що йде, у списку не показується');
  const stopping = s.record.stop();
  const groups = await s.record.list('song');
  await stopping;
  assert.equal(groups.length, 1);
  assert.equal(groups[0].day, '2026-12-02');
});

// M13 (ADR-0029): «Оновити» не перезавантажує сторінку посеред запису — чекає `idle`.
test('busy/idle: запис іде (і поки браузер питає мікрофон) — busy; idle виконується після «Стоп»', async () => {
  /** @type {() => void} */
  let allow = () => {};
  const s = setup({ recorder: fakeRecorder({ gate: new Promise((r) => (allow = () => r(undefined))) }) });
  assert.equal(s.record.busy(), false);
  await s.record.idle(); // без запису — одразу
  const started = s.record.start('song');
  assert.equal(s.record.busy(), true, 'мікрофон ще не дозволено, але запис уже починається');
  let idle = false;
  const waiting = s.record.idle().then(() => void (idle = true));
  allow();
  await started;
  s.recorder.emit('a');
  await tick();
  assert.equal(idle, false, 'поки запис іде, idle не виконується');
  await s.record.stop();
  await waiting;
  assert.equal(idle, true);
  assert.equal(s.record.busy(), false);
});

test('busy/idle: старт не вдався (мікрофон заборонено) — idle виконується', async () => {
  const s = setup({ recorder: fakeRecorder({ deny: true }) });
  const started = s.record.start('song');
  const waiting = s.record.idle();
  await assert.rejects(started, { name: 'NotAllowedError' });
  await waiting;
  assert.equal(s.record.busy(), false);
});

test('busyAnywhere/idleAnywhere: запис в іншій вкладці видно за її позначкою; idleAnywhere — після її відпускання', async () => {
  const locks = createMemoryLocks({ others: [LOCK('other')] });
  const s = setup({ locks });
  assert.equal(s.record.busy(), false);
  assert.equal(await s.record.busyAnywhere(), true);
  let idle = false;
  const waiting = s.record.idleAnywhere().then(() => void (idle = true));
  await tick();
  assert.equal(idle, false);
  locks.release(LOCK('other'));
  await waiting;
  assert.equal(await s.record.busyAnywhere(), false);
});

test('busyAnywhere: власний запис теж рахується (і поки браузер питає мікрофон — ще до позначки)', async () => {
  /** @type {() => void} */
  let allow = () => {};
  const s = setup({ recorder: fakeRecorder({ gate: new Promise((r) => (allow = () => r(undefined))) }) });
  const started = s.record.start('song');
  assert.equal(await s.record.busyAnywhere(), true);
  allow();
  await started;
  assert.equal(await s.record.busyAnywhere(), true);
  await s.record.stop();
  assert.equal(await s.record.busyAnywhere(), false);
});

/**
 * Файлове сховище, у якому файл є в списку, але читання його не знаходить — як OPFS, коли вкладка, що
 * закривається, саме підміняє файл (`createWritable` → `close()`).
 * @param {ReturnType<typeof createMemoryFileStore>} files
 * @param {'throws' | 'missing'} how `throws` — `NotFoundError` з `getFile()`; `missing` — адаптер повернув `undefined`
 */
function flakyRead(files, how) {
  let broken = true;
  return {
    heal: () => void (broken = false),
    store: {
      reader: {
        ...files.reader,
        /** @param {string} name */
        read: async (name) => {
          if (!broken) return files.reader.read(name);
          if (how === 'missing') return undefined;
          throw Object.assign(new Error('A requested file or directory could not be found'), { name: 'NotFoundError' });
        },
      },
      writer: files.writer,
    },
  };
}

for (const how of /** @type {const} */ (['throws', 'missing'])) {
  test(`відновлення: файл мертвого запису на мить читання ${how === 'throws' ? 'кидає NotFoundError' : 'зник'} — запис лишається незавершеним (не падає, не видаляється); наступний запуск відновлює`, async () => {
    const stores = createMemoryStores();
    const files = createMemoryFileStore();
    const first = setup({ stores, files });
    const { id } = await first.record.start('song');
    first.advance(1000);
    first.recorder.emit('a');
    await tick();
    await tick();
    // Вкладку закрито посеред дописування: нова вкладка бачить файл у списку, але не може його прочитати.
    const flaky = flakyRead(files, how);
    const second = createRecord({
      recordings: stores.recordings,
      files: flaky.store,
      recorder: fakeRecorder(),
      locks: createMemoryLocks(),
      clock: { now: () => T0 },
      ids: { newId: () => 'x' },
      calendar: { dayOf: () => '2026-12-02' },
      logger: { warn: () => {} },
    });
    assert.deepEqual(await second.recover(), { finalized: 0, discarded: 0, orphans: 0 });
    assert.equal((await stores.recordings.reader.get(id))?.finalized, false, 'метадані на місці, незавершені');
    assert.deepEqual(await files.reader.list(), [`${id}.webm`], 'файл не видалено як сироту');
    // Наступний запуск: файл читається — запис завершено як відновлений.
    flaky.heal();
    assert.deepEqual(await second.recover(), { finalized: 1, discarded: 0, orphans: 0 });
    assert.equal((await stores.recordings.reader.get(id))?.recovered, true);
  });
}

test('відновлення: інша помилка читання (не NotFoundError) не ковтається', async () => {
  const stores = createMemoryStores();
  const files = createMemoryFileStore();
  await stores.recordings.writer.put({ id: 'r', songId: 'song', startedAt: T0, durationMs: 1, file: 'r.webm', finalized: false });
  await files.writer.write('r.webm', new Uint8Array([1]));
  const s = setup({ stores, files: { reader: { ...files.reader, read: async () => { throw Object.assign(new Error('x'), { name: 'NotReadableError' }); } }, writer: files.writer } });
  await assert.rejects(s.record.recover(), { name: 'NotReadableError' });
  assert.equal((await stores.recordings.reader.get('r'))?.finalized, false);
});
