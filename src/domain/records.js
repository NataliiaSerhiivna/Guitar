// Записи застосунку, крім табу (модель — docs/architecture.md, «Модель даних»).
// Лише типи: їх створює сам застосунок, а не зовнішнє джерело, тож схеми й перевірки немає (ADR-0004).
// Час — мілісекунди від епохи Unix (як `Date.now()`), щоб записи сортувалися як числа.

/**
 * Пісня в бібліотеці. `tabId` і `level` немає, якщо PDF без табу збережено як вкладення (spec F2):
 * без табу складність не рахується, бібліотека показує «—» (ADR-0019).
 * `sourceFileId` — ім'я файлу оригіналу в OPFS `/sources` (`{sourceHash}.{ext}`).
 * `id` пісні не залежить від хешу (на відміну від `Tab.id`, ADR-0019).
 * @typedef {{
 *   id: string,
 *   title: string,
 *   artist: string,
 *   status: 'imported' | 'learning' | 'learned',
 *   level?: number,
 *   tabId?: string,
 *   sourceFileId: string,
 *   createdAt: number,
 * }} Song
 */

/**
 * Нотатка до фрагмента: діапазон тактів `fromBar…toBar` (номери `Bar.index`) і текст (spec F5).
 * @typedef {{ id: string, songId: string, fromBar: number, toBar: number, text: string }} FragmentNote
 */

/**
 * Метадані аудіозапису. Сам звук — файл `file` в OPFS `/recordings`.
 * `finalized: false` — запис не завершено (вкладку закрили посеред запису), його відновлюють при запуску (F17).
 * `durationMs` під час запису оновлюється з кожною частиною звуку, тож після падіння відома з точністю до частини.
 * `recovered: true` — запис завершено відновленням, а не кнопкою «Стоп» (ADR-0028); останню частину могло бути втрачено.
 * @typedef {{
 *   id: string,
 *   songId: string,
 *   startedAt: number,
 *   durationMs: number,
 *   file: string,
 *   finalized: boolean,
 *   recovered?: boolean,
 * }} Recording
 */

/**
 * Подія журналу занять (ADR-0008): лише додається, не змінюється.
 * `accuracy` — частка 0…1, `problemBars` — номери тактів, `durationMs` — від старту мікрофона до зупинки,
 * `bpmPercent` — темп проходу у % від темпу табу (метроном увімкнений увесь прохід, значення на кінець проходу);
 * `null` — прохід або його частина без метронома (ADR-0027). Події до M9 мають 100, хоча метронома тоді не було.
 * @typedef {{
 *   id: string,
 *   songId: string,
 *   at: number,
 *   type: 'attempt-finished',
 *   durationMs: number,
 *   bpmPercent: number | null,
 *   fromBar: number,
 *   toBar: number,
 *   accuracy: number,
 *   mistakes: number,
 *   problemBars: number[],
 * }} SessionEvent
 */

export {};
