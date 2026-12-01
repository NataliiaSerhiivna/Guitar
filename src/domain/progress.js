// Журнал занять і статистика (M11, spec F15; ADR-0008, ADR-0026). Чисті функції.
// Журнал — лише додавання `SessionEvent`; будь-яка статистика рахується тут із подій під час читання,
// окремої таблиці статистики немає. Межу доби домен сам не знає (часовий пояс і перехід на літній час —
// властивість середовища): функцію «момент → день» передає сервіс (порт Calendar).

/** @typedef {import('./records.js').SessionEvent} SessionEvent */
/** @typedef {import('./listening.js').Summary} Summary */
/** @typedef {import('./tab-schema.js').Tab} Tab */

/**
 * Момент (мс від епохи Unix) → ключ дня `YYYY-MM-DD` у часовому поясі користувачки.
 * @typedef {(at: number) => string} DayOf
 */

/** Темп спроби, % від темпу табу. Сповільнення (M9) відкладено, тож поки кожна спроба — у повному темпі. */
export const FULL_TEMPO_PERCENT = 100;

/** Скільки найпроблемніших тактів показувати в статистиці пісні. */
export const FREQUENT_BARS_SHOWN = 3;

/**
 * Такти фрагмента так, як їх обрала користувачка: виділені, а без виділення — увесь таб.
 * Не з очікуваних подій: такт лише з X чи паузою на краю виділення там відсутній (`/code-review` M11).
 * @param {Pick<Tab, 'bars'>} tab перевірений таб, такти за зростанням `index` (ADR-0013)
 * @param {{ fromBar?: number, toBar?: number }} range
 */
export const fragmentBars = (tab, { fromBar, toBar } = {}) => ({
  fromBar: fromBar ?? tab.bars[0]?.index ?? 0,
  toBar: toBar ?? tab.bars.at(-1)?.index ?? 0,
});

/**
 * Подія журналу зі спроби «слухаю» або `null`, якщо записувати нічого:
 * не почуто жодної ноти (випадкові «Слухаю → Стоп») або у фрагменті немає обов'язкових нот.
 * @param {{
 *   id: string, songId: string, startedAt: number, at: number,
 *   bars: { fromBar: number, toBar: number }, summary: Summary,
 * }} attempt
 * @returns {SessionEvent | null}
 */
export function attemptEvent({ id, songId, startedAt, at, bars, summary }) {
  if (summary.accuracy === null || summary.hits + summary.extras === 0) return null;
  return {
    id,
    songId,
    at,
    type: 'attempt-finished',
    durationMs: Math.max(0, at - startedAt),
    bpmPercent: FULL_TEMPO_PERCENT,
    fromBar: bars.fromBar,
    toBar: bars.toBar,
    accuracy: summary.accuracy,
    mistakes: summary.mistakes,
    problemBars: summary.problemBars.map((b) => b.bar),
  };
}

/**
 * @typedef {{
 *   songId: string,
 *   attempts: number,
 *   totalMs: number,
 *   days: number,
 *   lastAt: number,
 *   lastAccuracy: number,
 *   bestAccuracy: number,
 *   problemBars: { bar: number, attempts: number }[],
 * }} SongStats
 */

/**
 * @typedef {{ day: string, totalMs: number, events: SessionEvent[] }} JournalDay
 */

/**
 * @typedef {{
 *   attempts: number,
 *   totalMs: number,
 *   days: number,
 *   songs: SongStats[],
 *   byDay: JournalDay[],
 * }} JournalStats
 */

/** @param {SessionEvent[]} events */
const byTime = (events) => [...events].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/** @param {SessionEvent[]} events */
const totalMs = (events) => events.reduce((sum, e) => sum + e.durationMs, 0);

/**
 * Такти, що найчастіше були проблемними: у скількох спробах такт потрапив у `problemBars`.
 * @param {SessionEvent[]} events
 */
function frequentProblemBars(events) {
  /** @type {Map<number, number>} */
  const counts = new Map();
  for (const e of events) for (const bar of new Set(e.problemBars)) counts.set(bar, (counts.get(bar) ?? 0) + 1);
  return [...counts]
    .map(([bar, attempts]) => ({ bar, attempts }))
    .sort((a, b) => b.attempts - a.attempts || a.bar - b.bar)
    .slice(0, FREQUENT_BARS_SHOWN);
}

/**
 * Статистика однієї пісні. `events` — події лише цієї пісні, не порожні.
 * @param {string} songId
 * @param {SessionEvent[]} events за зростанням часу
 * @param {DayOf} dayOf
 * @returns {SongStats}
 */
function songStats(songId, events, dayOf) {
  const last = /** @type {SessionEvent} */ (events.at(-1));
  return {
    songId,
    attempts: events.length,
    totalMs: totalMs(events),
    days: new Set(events.map((e) => dayOf(e.at))).size,
    lastAt: last.at,
    lastAccuracy: last.accuracy,
    bestAccuracy: events.reduce((best, e) => Math.max(best, e.accuracy), 0),
    problemBars: frequentProblemBars(events),
  };
}

/**
 * Уся статистика журналу: загальна, по піснях (недавні першими) і заняття за днями (новіші першими).
 * @param {SessionEvent[]} log події в будь-якому порядку
 * @param {DayOf} dayOf
 * @returns {JournalStats}
 */
export function journalStats(log, dayOf) {
  const events = byTime(log);
  /** @type {Map<string, SessionEvent[]>} */
  const bySong = new Map();
  /** @type {Map<string, SessionEvent[]>} */
  const byDay = new Map();
  /** @param {Map<string, SessionEvent[]>} groups @param {string} key @param {SessionEvent} e */
  const add = (groups, key, e) => {
    const list = groups.get(key);
    if (list) list.push(e);
    else groups.set(key, [e]);
  };
  for (const e of events) {
    add(bySong, e.songId, e);
    add(byDay, dayOf(e.at), e);
  }
  return {
    attempts: events.length,
    totalMs: totalMs(events),
    days: byDay.size,
    songs: [...bySong]
      .map(([songId, list]) => songStats(songId, list, dayOf))
      .sort((a, b) => b.lastAt - a.lastAt),
    byDay: [...byDay]
      .map(([day, list]) => ({ day, totalMs: totalMs(list), events: [...list].reverse() }))
      .sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0)),
  };
}
