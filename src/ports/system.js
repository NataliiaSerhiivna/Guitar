// Порти середовища: хеш, час, календар, ідентифікатори. Шар app не звертається до `crypto` чи `Date` напряму
// (ESLint no-undef), тож отримує їх через ці порти (ADR-0019). Лише контракти (JSDoc-типи).
// Реалізація — src/adapters/system.js (WebCrypto працює і в браузері, і в Node 22).

/**
 * `sha256` — SHA-256 байтів як 64 малі шістнадцяткові цифри (формат `Tab.sourceHash`).
 * @typedef {{ sha256(bytes: Uint8Array): Promise<string> }} Hasher
 */

/**
 * `now` — мілісекунди від епохи Unix (як `Date.now()`).
 * @typedef {{ now(): number }} Clock
 */

/**
 * `newId` — новий унікальний рядок-ідентифікатор (id пісні).
 * @typedef {{ newId(): string }} IdGenerator
 */

/**
 * `dayOf` — день моменту `at` (мс від епохи Unix) у часовому поясі користувачки, ключем `YYYY-MM-DD`.
 * Межа доби враховує перехід на літній і зимовий час: зсув від UTC береться для самого моменту,
 * а не один на весь журнал (ADR-0026).
 * @typedef {{ dayOf(at: number): string }} Calendar
 */

/**
 * Журнал для збоїв, які не зупиняють роботу і не показуються користувачці (наприклад, не оновилася тривалість
 * запису, а звук пишеться далі). Шар app не має `console` (ESLint no-undef), тому — через порт.
 * @typedef {{ warn(message: string, error: unknown): void }} Logger
 */

/**
 * Захист сховища від очищення браузером (`navigator.storage`, ADR-0001, ADR-0029). `persisted` — чи вже
 * захищене; `persist` — попросити захист, повертає, чи дано. Браузер вирішує сам (у Chrome — за залученістю
 * до сайту), без діалогу. Немає API — обидва `false`.
 * @typedef {{ persisted(): Promise<boolean>, persist(): Promise<boolean> }} StoragePersistence
 */

/**
 * Оновлення застосунку (service worker, ADR-0029). `activate` — увімкнути нову версію, що вже завантажилася й чекає;
 * `reload` — перезавантажити сторінку, щоб вона працювала на новій версії.
 * @typedef {{ activate(): Promise<void>, reload(): void }} AppUpdater
 */

/**
 * Таймер для сервісів (у шарі app немає `setTimeout`, ESLint no-undef): `after(ms)` виконується через `ms` мс.
 * @typedef {{ after(ms: number): Promise<void> }} Timer
 */

export {};
