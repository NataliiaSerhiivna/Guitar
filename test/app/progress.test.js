// Сервіс Progress (M11, ADR-0026): журнал і статистика з адаптерами в пам'яті та справжнім календарем Intl.
// Головне тут — межа доби в день переходу часу: зсув від UTC змінюється посеред ночі, тож один зсув
// на весь журнал зливає чи ділить дні неправильно. Пояс задано явно (Europe/Kyiv), щоб тест не залежав від машини.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStores } from '../../src/adapters/memory/memory-stores.js';
import { createIntlCalendar } from '../../src/adapters/system.js';
import { createProgress } from '../../src/app/progress.js';

const KYIV = createIntlCalendar('Europe/Kyiv');
const HOUR = 3600_000;

/**
 * @param {string} id
 * @param {number} at
 * @param {string} [songId]
 * @returns {import('../../src/domain/records.js').SessionEvent}
 */
const event = (id, at, songId = 's1') => ({
  id,
  songId,
  at,
  type: 'attempt-finished',
  durationMs: 600_000,
  bpmPercent: 100,
  fromBar: 1,
  toBar: 4,
  accuracy: 0.8,
  mistakes: 1,
  problemBars: [2],
});

/** @param {import('../../src/domain/records.js').SessionEvent[]} events */
async function progressWith(events, calendar = KYIV) {
  const stores = createMemoryStores();
  await stores.songs.writer.put({ id: 's1', title: 'Мовчати', artist: '', status: 'learning', level: 40, tabId: 't', sourceFileId: 'f.pdf', createdAt: 0 });
  for (const e of events) await stores.sessions.writer.append(e);
  return createProgress({ sessions: stores.sessions.reader, songs: stores.songs.reader, calendar, practice: { settled: async () => {} } });
}

test('Calendar: день у поясі Києва, а не в UTC', () => {
  // 2026-12-01 23:30 UTC — у Києві (UTC+2) вже 2 грудня.
  assert.equal(KYIV.dayOf(Date.UTC(2026, 11, 1, 23, 30)), '2026-12-02');
  assert.equal(createIntlCalendar('UTC').dayOf(Date.UTC(2026, 11, 1, 23, 30)), '2026-12-01');
});

// Перехід на зимовий час: 2026-10-25 о 04:00 літнього (01:00 UTC) годинник іде на 03:00. До переходу — UTC+3.
test('Progress: заняття біля півночі в день переходу на зимовий час — два різні дні', async () => {
  const beforeMidnight = Date.UTC(2026, 9, 24, 20, 30); // 24.10, 23:30 за Києвом (UTC+3)
  const afterMidnight = Date.UTC(2026, 9, 24, 21, 30); // 25.10, 00:30 за Києвом (UTC+3)
  const repeatedHour = [Date.UTC(2026, 9, 25, 0, 30), Date.UTC(2026, 9, 25, 1, 30)]; // 03:30 двічі: літнього і зимового
  const progress = await progressWith([
    event('a', beforeMidnight),
    event('b', afterMidnight),
    event('c', repeatedHour[0]),
    event('d', repeatedHour[1]),
  ]);
  const journal = await progress.journal();
  assert.deepEqual(journal.byDay.map((d) => [d.day, d.events.map((e) => e.id)]), [
    ['2026-10-25', ['d', 'c', 'b']],
    ['2026-10-24', ['a']],
  ]);
  assert.equal(journal.days, 2);

  // Тест справді ловить помилку: з одним зсувом (зимовим, UTC+2, як «зараз» після переходу)
  // 23:30 і 00:30 потрапили б в один день — 24.10.
  const fixedOffset = { dayOf: (/** @type {number} */ at) => new Date(at + 2 * HOUR).toISOString().slice(0, 10) };
  const wrong = await (await progressWith([event('a', beforeMidnight), event('b', afterMidnight)], fixedOffset)).journal();
  assert.equal(wrong.days, 1);
});

// Перехід на літній час: 2026-03-29 о 03:00 зимового (01:00 UTC) годинник іде на 04:00. Після переходу — UTC+3.
test('Progress: заняття біля півночі в день переходу на літній час — два різні дні', async () => {
  const beforeMidnight = Date.UTC(2026, 2, 28, 21, 45); // 28.03, 23:45 за Києвом (UTC+2)
  const afterMidnight = Date.UTC(2026, 2, 28, 22, 15); // 29.03, 00:15 за Києвом (UTC+2)
  const afterSwitch = Date.UTC(2026, 2, 29, 20, 59); // 29.03, 23:59 за Києвом (UTC+3)
  const nextDay = Date.UTC(2026, 2, 29, 21, 1); // 30.03, 00:01 за Києвом (UTC+3)
  const journal = await (await progressWith([event('a', beforeMidnight), event('b', afterMidnight), event('c', afterSwitch), event('d', nextDay)])).journal();
  assert.deepEqual(journal.byDay.map((d) => [d.day, d.events.map((e) => e.id)]), [
    ['2026-03-30', ['d']],
    ['2026-03-29', ['c', 'b']],
    ['2026-03-28', ['a']],
  ]);
});

test('Progress: назви пісень з бібліотеки; пісні, якої немає, — null', async () => {
  const progress = await progressWith([event('a', Date.UTC(2026, 11, 1, 10)), event('b', Date.UTC(2026, 11, 1, 11), 'gone')]);
  const journal = await progress.journal();
  assert.deepEqual(journal.songs.map((s) => [s.songId, s.title]), [
    ['gone', null],
    ['s1', 'Мовчати'],
  ]);
  assert.equal(journal.titleOf('s1'), 'Мовчати');
  assert.equal(journal.totalMs, 1_200_000);
});

test('Progress: порожній журнал', async () => {
  const journal = await (await progressWith([])).journal();
  assert.deepEqual([journal.attempts, journal.songs, journal.byDay], [0, [], []]);
});
