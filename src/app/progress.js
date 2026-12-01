// Сервіс Progress (M11, spec F15; ADR-0008, ADR-0026): журнал занять і статистика для екрана «Журнал».
// Лише читає: журнал (записувач — Practice) і пісні (записувач — ManageSongs), щоб показати назви.
// Перед читанням чекає, поки Practice допише вже розпочаті зупинки (`settled`), — щоб щойно зіграна спроба
// не загубилась, якщо в «Журнал» перейшли посеред гри.
// Статистика — доменна `journalStats` від усього журналу; межу доби дає порт Calendar (перехід часу — його справа).
import { journalStats } from '../domain/progress.js';

/**
 * Статистика пісні з назвою; `title` — `null`, якщо пісні в бібліотеці немає.
 * @typedef {import('../domain/progress.js').SongStats & { title: string | null }} SongProgress
 */

/**
 * @param {{
 *   sessions: import('../ports/storage.js').SessionLogReader,
 *   songs: import('../ports/storage.js').SongReader,
 *   calendar: import('../ports/system.js').Calendar,
 *   practice: { settled(): Promise<unknown> },
 * }} deps
 */
export function createProgress({ sessions, songs, calendar, practice }) {
  return {
    /** Увесь журнал зі статистикою; назви пісень за `songId`. */
    async journal() {
      await practice.settled();
      const [log, library] = await Promise.all([sessions.listAll(), songs.list()]);
      const stats = journalStats(log, (at) => calendar.dayOf(at));
      /** @type {Map<string, string>} */
      const titles = new Map(library.map((s) => [s.id, s.title]));
      return {
        ...stats,
        /** @type {SongProgress[]} */
        songs: stats.songs.map((s) => ({ ...s, title: titles.get(s.songId) ?? null })),
        /** @param {string} songId */
        titleOf: (songId) => titles.get(songId) ?? null,
      };
    },
  };
}

/** @typedef {ReturnType<typeof createProgress>} Progress */
/** @typedef {Awaited<ReturnType<Progress['journal']>>} Journal */
