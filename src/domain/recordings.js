// Аудіозаписи (M12, spec F13, F14, F17; ADR-0002, ADR-0028). Чисті функції.
// Звук — файл OPFS `/recordings/{id}.webm`, метадані — `Recording` в IndexedDB. Спільної транзакції між ними
// немає, тож після падіння вкладки вони можуть розійтися. Що з цим робити при запуску, вирішує `planRecovery`,
// а сервіс Record лише виконує план.

/** @typedef {import('./records.js').Recording} Recording */

/** Розширення файлу запису: MediaRecorder у Chrome пише webm (порт Recorder). */
const EXTENSION = '.webm';

/** Ім'я файлу звуку для запису `id`. @param {string} id */
export const recordingFile = (id) => `${id}${EXTENSION}`;

/**
 * `id` запису з імені файлу або `undefined`, якщо ім'я не наше (тоді файл — сирота).
 * @param {string} name
 */
export const recordingIdOf = (name) => (name.endsWith(EXTENSION) && name.length > EXTENSION.length ? name.slice(0, -EXTENSION.length) : undefined);

/**
 * План відновлення при запуску (F17). Вхід:
 * - `unfinalized` — метадані з `finalized: false`, крім записів, які зараз живі в іншій вкладці;
 * - `files` — імена файлів папки `/recordings`, узяті **до** метаданих (тоді файл живого запису вже має метадані:
 *   Record пише метадані раніше за перший шматок звуку);
 * - `known` — `id` усіх записів, що мають метадані (і завершених, і незавершених, і живих);
 * - `sizes` — розміри файлів незавершених записів, байти (файл без розміру тут вважається непорожнім).
 *   Порожній файл лишається, якщо вкладку закрили посеред першої частини: адаптер створює файл до запису байтів.
 *
 * Вихід — що зробити:
 * - `finalize` — файл є і непорожній: запис завершити з тривалістю, збереженою з останньою частиною,
 *   і позначкою `recovered`;
 * - `discard` — файлу немає або він порожній (вкладку закрили до чи посеред першої частини): метадані й файл видалити.
 *   Порожній файл нічого не відтворює, а «0:00 відновлено» у списку лише плутає (`/code-review` M12);
 * - `orphans` — файли без метаданих (падіння посеред видалення, яке спершу прибирає метадані): видалити.
 * @param {{ unfinalized: Recording[], files: string[], known: Iterable<string>, sizes?: Readonly<Record<string, number>> }} input
 * @returns {{ finalize: Recording[], discard: Recording[], orphans: string[] }}
 */
export function planRecovery({ unfinalized, files, known, sizes = {} }) {
  const present = new Set(files);
  const ids = new Set(known);
  for (const r of unfinalized) ids.add(r.id);
  /** @param {Recording} r */
  const playable = (r) => present.has(r.file) && sizes[r.file] !== 0;
  return {
    finalize: unfinalized.filter(playable).map((r) => ({ ...r, finalized: true, recovered: true })),
    discard: unfinalized.filter((r) => !playable(r)),
    orphans: files.filter((name) => {
      const id = recordingIdOf(name);
      return id === undefined || !ids.has(id);
    }),
  };
}

/**
 * Список записів пісні за днями (F14): найновіший день першим, у дні — найновіший запис першим.
 * Незавершені записи (іде запис в цій чи іншій вкладці) у список не потрапляють.
 * @param {Recording[]} recordings
 * @param {(at: number) => string} dayOf день `YYYY-MM-DD` у часовому поясі користувачки (порт Calendar)
 * @returns {{ day: string, recordings: Recording[] }[]}
 */
export function groupByDay(recordings, dayOf) {
  const sorted = recordings.filter((r) => r.finalized).sort((a, b) => b.startedAt - a.startedAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  /** @type {Map<string, Recording[]>} */
  const days = new Map();
  for (const r of sorted) {
    const day = dayOf(r.startedAt);
    const list = days.get(day);
    if (list) list.push(r);
    else days.set(day, [r]);
  }
  return [...days].map(([day, list]) => ({ day, recordings: list }));
}
