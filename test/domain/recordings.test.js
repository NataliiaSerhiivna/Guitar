// Аудіозаписи (M12, ADR-0028): план відновлення і список за днями — чисті функції в Node.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupByDay, planRecovery, recordingFile, recordingIdOf } from '../../src/domain/recordings.js';

/**
 * @param {string} id
 * @param {Partial<import('../../src/domain/records.js').Recording>} [fields]
 * @returns {import('../../src/domain/records.js').Recording}
 */
const rec = (id, fields = {}) => ({ id, songId: 's1', startedAt: 0, durationMs: 0, file: recordingFile(id), finalized: false, ...fields });

const utcDay = (/** @type {number} */ at) => new Date(at).toISOString().slice(0, 10);
const T0 = Date.UTC(2026, 11, 1, 10);
const DAY = 24 * 3600 * 1000;

test('ім\'я файлу і id запису — взаємно обернені; чуже ім\'я — без id', () => {
  assert.equal(recordingFile('a1'), 'a1.webm');
  assert.equal(recordingIdOf('a1.webm'), 'a1');
  assert.equal(recordingIdOf('.webm'), undefined);
  assert.equal(recordingIdOf('notes.txt'), undefined);
});

test('незавершений запис з файлом завершується з тривалістю останньої частини і позначкою «відновлено»', () => {
  const plan = planRecovery({ unfinalized: [rec('a', { durationMs: 3000 })], files: ['a.webm'], known: [] });
  assert.deepEqual(plan.finalize, [rec('a', { durationMs: 3000, finalized: true, recovered: true })]);
  assert.deepEqual(plan.discard, []);
  assert.deepEqual(plan.orphans, []);
});

test('незавершений запис без файлу (закрили до першої частини) — метадані видаляються', () => {
  const plan = planRecovery({ unfinalized: [rec('a')], files: [], known: [] });
  assert.deepEqual(plan.finalize, []);
  assert.deepEqual(plan.discard, [rec('a')]);
});

test('порожній файл (вкладку закрили посеред першої частини) — як відсутній: discard, а не «0:00 відновлено»', () => {
  const plan = planRecovery({
    unfinalized: [rec('a'), rec('b', { durationMs: 1000 })],
    files: ['a.webm', 'b.webm'],
    sizes: { 'a.webm': 0, 'b.webm': 15 },
    known: [],
  });
  assert.deepEqual(plan.discard.map((r) => r.id), ['a']);
  assert.deepEqual(plan.finalize.map((r) => r.id), ['b']);
  assert.deepEqual(plan.orphans, [], 'файл порожнього запису видаляється разом з ним, а не як сирота');
});

test('файл без метаданих (падіння посеред видалення) і чужий файл — сироти; файли завершених записів не чіпаються', () => {
  const plan = planRecovery({ unfinalized: [], files: ['done.webm', 'gone.webm', 'x.txt'], known: ['done'] });
  assert.deepEqual(plan.orphans, ['gone.webm', 'x.txt']);
  assert.deepEqual(plan.finalize, []);
});

test('файл незавершеного запису не вважається сиротою, навіть якщо його немає в known', () => {
  const plan = planRecovery({ unfinalized: [rec('a')], files: ['a.webm'], known: [] });
  assert.deepEqual(plan.orphans, []);
});

test('план не змінює вхідних записів', () => {
  const input = rec('a');
  planRecovery({ unfinalized: [input], files: ['a.webm'], known: [] });
  assert.equal(input.finalized, false);
  assert.equal(input.recovered, undefined);
});

test('список за днями: найновіший день першим, у дні — найновіший запис першим, незавершені пропущено', () => {
  const groups = groupByDay(
    [
      rec('old', { startedAt: T0, finalized: true }),
      rec('live', { startedAt: T0 + DAY + 5, finalized: false }),
      rec('morning', { startedAt: T0 + DAY, finalized: true }),
      rec('evening', { startedAt: T0 + DAY + 3600_000, finalized: true }),
    ],
    utcDay,
  );
  assert.deepEqual(
    groups.map((g) => [g.day, g.recordings.map((r) => r.id)]),
    [
      ['2026-12-02', ['evening', 'morning']],
      ['2026-12-01', ['old']],
    ],
  );
});

test('однаковий час — порядок за id (стабільний), порожній список — порожньо', () => {
  const groups = groupByDay([rec('a', { startedAt: T0, finalized: true }), rec('b', { startedAt: T0, finalized: true })], utcDay);
  assert.deepEqual(groups[0].recordings.map((r) => r.id), ['b', 'a']);
  assert.deepEqual(groupByDay([], utcDay), []);
});
