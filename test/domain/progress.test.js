// Журнал занять і статистика (M11, ADR-0008, ADR-0026): чисті функції в Node.
// День тут — простий UTC-ключ: межу доби з переходом часу перевіряє test/app/progress.test.js зі справжнім Calendar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attemptEvent, FREQUENT_BARS_SHOWN, fragmentBars, journalStats } from '../../src/domain/progress.js';

/** @type {import('../../src/domain/progress.js').DayOf} */
const utcDay = (at) => new Date(at).toISOString().slice(0, 10);
const DAY = 24 * 3600 * 1000;
const T0 = Date.UTC(2026, 11, 1, 10);

/**
 * @param {Partial<import('../../src/domain/records.js').SessionEvent>} fields
 * @returns {import('../../src/domain/records.js').SessionEvent}
 */
const ev = (fields) => ({
  id: 'e',
  songId: 's1',
  at: T0,
  type: 'attempt-finished',
  durationMs: 60_000,
  bpmPercent: 100,
  fromBar: 1,
  toBar: 4,
  accuracy: 0.5,
  mistakes: 1,
  problemBars: [],
  ...fields,
});

/** @param {Partial<import('../../src/domain/listening.js').Summary>} fields @returns {import('../../src/domain/listening.js').Summary} */
const summary = (fields) => ({
  required: 4,
  hits: 3,
  octaveHits: 0,
  skipped: 1,
  extras: 0,
  unplayed: 0,
  mistakes: 1,
  accuracy: 0.75,
  completed: true,
  problemBars: [{ bar: 3, mistakes: 1 }],
  ...fields,
});

const BARS = { fromBar: 2, toBar: 3 };

test('attemptEvent: подія з підсумку — такти фрагмента, тривалість, темп проходу, номери проблемних тактів', () => {
  const event = attemptEvent({ id: 'e1', songId: 's1', startedAt: 1000, at: 61_000, bars: BARS, summary: summary({}), bpmPercent: 80 });
  assert.deepEqual(event, {
    id: 'e1',
    songId: 's1',
    at: 61_000,
    type: 'attempt-finished',
    durationMs: 60_000,
    bpmPercent: 80,
    fromBar: 2,
    toBar: 3,
    accuracy: 0.75,
    mistakes: 1,
    problemBars: [3],
  });
});

test('attemptEvent: прохід без метронома — bpmPercent null (ADR-0027)', () => {
  assert.equal(attemptEvent({ id: 'e', songId: 's', startedAt: 0, at: 1, bars: BARS, summary: summary({}), bpmPercent: null })?.bpmPercent, null);
});

test('attemptEvent: нічого не почуто — не записується; лише зайві ноти — записується з точністю 0', () => {
  const base = { id: 'e', songId: 's', startedAt: 0, at: 5000, bars: BARS };
  assert.equal(attemptEvent({ ...base, summary: summary({ hits: 0, extras: 0, skipped: 0, mistakes: 0, accuracy: 0 }) }), null);
  assert.equal(attemptEvent({ ...base, summary: summary({ hits: 0, extras: 2, skipped: 0, mistakes: 2, accuracy: 0 }) })?.accuracy, 0);
});

test('attemptEvent: фрагмент без обов\'язкових нот (точність null) — не записується', () => {
  assert.equal(attemptEvent({ id: 'e', songId: 's', startedAt: 0, at: 1, bars: BARS, summary: summary({ accuracy: null, required: 0 }) }), null);
});

test('attemptEvent: годинник пішов назад — тривалість 0, а не від\'ємна', () => {
  assert.equal(attemptEvent({ id: 'e', songId: 's', startedAt: 5000, at: 1000, bars: BARS, summary: summary({}) })?.durationMs, 0);
});

test('fragmentBars: виділення — як є (навіть якщо крайній такт без нот з висотою); без виділення — увесь таб', () => {
  // Такт 4 — лише пауза: очікуваних подій у ньому немає, але виділено 1–4, тож і в журналі 1–4 (`/code-review` M11).
  const tab = { bars: [{ index: 1, events: [] }, { index: 2, events: [] }, { index: 4, events: [] }] };
  assert.deepEqual(fragmentBars(tab, { fromBar: 2, toBar: 4 }), { fromBar: 2, toBar: 4 });
  assert.deepEqual(fragmentBars(tab, {}), { fromBar: 1, toBar: 4 });
});

test('journalStats: порожній журнал', () => {
  assert.deepEqual(journalStats([], utcDay), { attempts: 0, totalMs: 0, days: 0, songs: [], byDay: [] });
});

test('journalStats: загальні цифри, пісні — недавні першими, остання й найкраща точність', () => {
  const log = [
    ev({ id: 'a', songId: 's1', at: T0, accuracy: 0.9 }),
    ev({ id: 'b', songId: 's2', at: T0 + 1000, accuracy: 0.4 }),
    ev({ id: 'c', songId: 's1', at: T0 + DAY, accuracy: 0.6, durationMs: 30_000 }),
  ];
  // Порядок у журналі не важить: статистика сама впорядковує за часом.
  const stats = journalStats([log[2], log[0], log[1]], utcDay);
  assert.equal(stats.attempts, 3);
  assert.equal(stats.totalMs, 150_000);
  assert.equal(stats.days, 2);
  assert.deepEqual(stats.songs.map((s) => s.songId), ['s1', 's2']);
  const [s1] = stats.songs;
  assert.deepEqual({ ...s1, problemBars: undefined }, {
    songId: 's1',
    attempts: 2,
    totalMs: 90_000,
    days: 2,
    lastAt: T0 + DAY,
    lastAccuracy: 0.6,
    bestAccuracy: 0.9,
    problemBars: undefined,
  });
});

test('journalStats: заняття за днями — новіші дні й новіші спроби першими, час за день', () => {
  const stats = journalStats(
    [ev({ id: 'a', at: T0 }), ev({ id: 'b', at: T0 + 3600_000, durationMs: 1000 }), ev({ id: 'c', at: T0 + 2 * DAY })],
    utcDay,
  );
  assert.deepEqual(stats.byDay.map((d) => [d.day, d.events.map((e) => e.id), d.totalMs]), [
    ['2026-12-03', ['c'], 60_000],
    ['2026-12-01', ['b', 'a'], 61_000],
  ]);
});

test('journalStats: проблемні такти пісні — у скількох спробах, частіші першими, такт рахується раз на спробу', () => {
  const stats = journalStats(
    [
      ev({ id: 'a', problemBars: [3, 5, 3] }),
      ev({ id: 'b', at: T0 + 1, problemBars: [5, 7] }),
      ev({ id: 'c', at: T0 + 2, problemBars: [5, 2, 9] }),
    ],
    utcDay,
  );
  assert.deepEqual(stats.songs[0].problemBars, [
    { bar: 5, attempts: 3 },
    { bar: 2, attempts: 1 },
    { bar: 3, attempts: 1 },
  ]);
  assert.equal(stats.songs[0].problemBars.length, FREQUENT_BARS_SHOWN);
});

test('journalStats: день визначає передана функція, а не UTC', () => {
  // Дві спроби з різницею в годину — в один день за UTC, але функція ділить їх північчю.
  const stats = journalStats([ev({ id: 'a', at: T0 }), ev({ id: 'b', at: T0 + 3600_000 })], (t) => (t < T0 + 1800_000 ? 'd1' : 'd2'));
  assert.equal(stats.days, 2);
  assert.equal(stats.songs[0].days, 2);
});
