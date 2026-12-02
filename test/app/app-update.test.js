// Оновлення застосунку (M13, ADR-0029): «Оновити» і перезавантаження чекають кінця запису (уточнення
// користувачки до плану M13). Record справжній (адаптери в пам'яті), мікрофон і SW — фейки.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryFileStore, createMemoryStores } from '../../src/adapters/memory/memory-stores.js';
import { createMemoryLocks } from '../../src/adapters/memory/memory-locks.js';
import { createRecord } from '../../src/app/record.js';
import { createAppUpdate } from '../../src/app/app-update.js';

const tick = () => new Promise((r) => setTimeout(r, 0));

/** Мікрофон, що віддає одну частину на «Стоп» (порт Recorder). */
const recorder = {
  open: async () => ({
    close: () => {},
    /** @param {(chunk: Blob) => void} onChunk */
    record: (onChunk) => ({ stop: async () => onChunk(new Blob(['x'])) }),
  }),
};

/** @param {{ locks?: ReturnType<typeof createMemoryLocks> }} [options] */
function setup({ locks = createMemoryLocks() } = {}) {
  const stores = createMemoryStores();
  let n = 0;
  const record = createRecord({
    recordings: stores.recordings,
    files: createMemoryFileStore(),
    recorder,
    locks,
    clock: { now: () => 0 },
    ids: { newId: () => `r${++n}` },
    calendar: { dayOf: () => '2026-12-02' },
    logger: { warn: () => {} },
  });
  const calls = { activate: 0, reload: 0 };
  const updater = {
    activate: async () => void (calls.activate += 1),
    reload: () => void (calls.reload += 1),
  };
  /** @type {(() => void)[]} */
  const timers = [];
  // Таймер, який тест «прокручує» сам: `fire()` виконує всі заплановані.
  const timer = { after: () => new Promise((resolve) => timers.push(() => resolve(undefined))) };
  const appUpdate = createAppUpdate({
    record: { busy: () => record.busy(), idle: () => record.idle(), busyAnywhere: () => record.busyAnywhere(), idleAnywhere: () => record.idleAnywhere() },
    updater,
    timer,
  });
  return { record, appUpdate, calls, updater, locks, fire: () => timers.splice(0).forEach((f) => f()) };
}

test('без запису «Оновити» вмикає нову версію одразу, onWait не викликається', async () => {
  const s = setup();
  let waited = false;
  await s.appUpdate.activate({ onWait: () => (waited = true) });
  assert.equal(s.calls.activate, 1);
  assert.equal(waited, false);
});

test('«Оновити» посеред запису: каже, що чекає, і вмикає нову версію лише після «Стоп»', async () => {
  const s = setup();
  await s.record.start('song');
  let waited = 0;
  const done = s.appUpdate.activate({ onWait: () => (waited += 1) });
  await tick();
  await tick();
  assert.equal(waited, 1, 'користувачка бачить, що оновлення чекає запису');
  assert.equal(s.calls.activate, 0, 'посеред запису нова версія не вмикається');
  await s.record.stop();
  await done;
  assert.equal(s.calls.activate, 1);
});

test('нова версія керує сторінкою (оновили в іншій вкладці) посеред запису — перезавантаження після «Стоп»', async () => {
  const s = setup();
  await s.record.start('song');
  let waited = false;
  const done = s.appUpdate.reload({ onWait: () => (waited = true) });
  await tick();
  assert.equal(waited, true);
  assert.equal(s.calls.reload, 0, 'перезавантаження обірвало б запис');
  await s.record.stop();
  await done;
  assert.equal(s.calls.reload, 1);
});

test('після idle запис почався знову (кнопка «Записати» в ту саму мить) — чекаємо й на нього: busy перевіряється знову', async () => {
  // Record, у якого після першого idle вже йде новий запис: з `if` замість `while` перезавантаження обірвало б його.
  const busy = [true, true, false];
  let idles = 0;
  let reloads = 0;
  let waits = 0;
  const appUpdate = createAppUpdate({
    record: { busy: () => busy.shift() ?? false, idle: async () => void (idles += 1), busyAnywhere: async () => false, idleAnywhere: async () => {} },
    updater: { activate: async () => {}, reload: () => void (reloads += 1) },
    timer: { after: () => new Promise(() => {}) },
  });
  await appUpdate.reload({ onWait: () => (waits += 1) });
  assert.equal(idles, 2);
  assert.equal(waits, 1, 'повідомлення «чекаю запис» — один раз');
  assert.equal(reloads, 1);
});

test('два одночасні «Оновити» — одне вмикання (правило 11; без спільного промісу їх було б два)', async () => {
  const s = setup();
  await s.record.start('song');
  const a = s.appUpdate.activate();
  const b = s.appUpdate.activate();
  await s.record.stop();
  await Promise.all([a, b]);
  assert.equal(s.calls.activate, 1);
});

test('вмикання не вдалося — наступне «Оновити» пробує знову', async () => {
  const s = setup();
  s.updater.activate = async () => {
    s.calls.activate += 1;
    if (s.calls.activate === 1) throw new Error('SW недоступний');
  };
  await assert.rejects(s.appUpdate.activate(), /SW недоступний/);
  await s.appUpdate.activate();
  assert.equal(s.calls.activate, 2);
});

const OTHER_TAB = 'guitar-diary:recording:other';

test('запис в іншій вкладці (її позначка «живий» зайнята): «Оновити» чекає, поки та вкладка не відпустить позначку', async () => {
  const s = setup({ locks: createMemoryLocks({ others: [OTHER_TAB] }) });
  let waited = false;
  const done = s.appUpdate.activate({ onWait: () => (waited = true) });
  await tick();
  await tick();
  assert.equal(waited, true, 'та сама підказка «чекаю кінця запису»');
  assert.equal(s.calls.activate, 0, 'нова версія перезавантажила б і вкладку, що пише');
  s.locks.release(OTHER_TAB); // «Стоп» в іншій вкладці
  await done;
  assert.equal(s.calls.activate, 1);
});

test('позначки, що не про записи, «Оновити» не тримають', async () => {
  const s = setup({ locks: createMemoryLocks({ others: ['something-else'] }) });
  await s.appUpdate.activate();
  assert.equal(s.calls.activate, 1);
});

test('два одночасні «Оновити» посеред запису — підказку «чекаю» отримують обидва', async () => {
  const s = setup();
  await s.record.start('song');
  let waits = 0;
  const a = s.appUpdate.activate({ onWait: () => (waits += 1) });
  const b = s.appUpdate.activate({ onWait: () => (waits += 1) });
  await tick();
  await tick();
  assert.equal(waits, 2);
  // Хто натиснув уже під час очікування — теж дізнається одразу.
  s.appUpdate.activate({ onWait: () => (waits += 1) });
  assert.equal(waits, 3);
  await s.record.stop();
  await Promise.all([a, b]);
  assert.equal(s.calls.activate, 1);
});

test('нова версія ввімкнена, а сторінку не перезавантажено за STUCK_MS — onStuck («перезавантажте вручну»)', async () => {
  const s = setup();
  let stuck = 0;
  await s.appUpdate.activate({ onStuck: () => (stuck += 1) });
  s.fire();
  await tick();
  assert.equal(stuck, 1);
});

test('сторінка почала перезавантажуватися вчасно — onStuck не викликається', async () => {
  const s = setup();
  let stuck = 0;
  await s.appUpdate.activate({ onStuck: () => (stuck += 1) });
  await s.appUpdate.reload();
  s.fire();
  await tick();
  assert.equal(stuck, 0);
  assert.equal(s.calls.reload, 1);
});
