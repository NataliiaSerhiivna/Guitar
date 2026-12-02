// Захист сховища від очищення (M13, ADR-0029): StorageGuard з фейковим `navigator.storage`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStorageGuard } from '../../src/app/storage-guard.js';

/** @param {{ persisted?: boolean, grant?: boolean }} [options] */
function fakePersistence({ persisted = false, grant = true } = {}) {
  const calls = { persisted: 0, persist: 0 };
  return {
    calls,
    async persisted() {
      calls.persisted += 1;
      await new Promise((r) => setTimeout(r, 1));
      return persisted;
    },
    async persist() {
      calls.persist += 1;
      persisted = grant;
      return grant;
    },
  };
}

test('уже захищене — persist не просимо', async () => {
  const persistence = fakePersistence({ persisted: true });
  assert.equal(await createStorageGuard({ persistence }).protect(), 'persisted');
  assert.equal(persistence.calls.persist, 0);
});

test('не захищене — просимо; браузер дав захист', async () => {
  const persistence = fakePersistence();
  assert.equal(await createStorageGuard({ persistence }).protect(), 'persisted');
  assert.equal(persistence.calls.persist, 1);
});

test('браузер відмовив — «denied», не помилка', async () => {
  const persistence = fakePersistence({ grant: false });
  assert.equal(await createStorageGuard({ persistence }).protect(), 'denied');
});

test('два одночасні protect — одне «прочитати → попросити» (правило 11)', async () => {
  const persistence = fakePersistence();
  const guard = createStorageGuard({ persistence });
  const [a, b] = await Promise.all([guard.protect(), guard.protect()]);
  assert.deepEqual([a, b], ['persisted', 'persisted']);
  assert.equal(persistence.calls.persisted, 1);
  assert.equal(persistence.calls.persist, 1);
});

test('помилка API — наступний protect пробує знову', async () => {
  let fail = true;
  const persistence = {
    persisted: async () => {
      if (fail) throw new Error('SecurityError');
      return true;
    },
    persist: async () => true,
  };
  const guard = createStorageGuard({ persistence });
  await assert.rejects(guard.protect(), /SecurityError/);
  fail = false;
  assert.equal(await guard.protect(), 'persisted');
});
