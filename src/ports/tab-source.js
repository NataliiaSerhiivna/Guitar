// Порт TabSource: зовнішній файл табу → сирий таб (ADR-0004: результат ще не перевірено).
// Лише контракт (JSDoc-типи). Реалізації: src/adapters/pdf-tab-parser.js (M2), ASCII — M3.

/**
 * Сирий таб від парсера: модель `Tab` без `id` і `sourceHash`. Їх додає ImportTab (M6) до перевірки,
 * бо парсер не знає, під яким id і з яким хешем оригіналу таб буде збережено (plan.md, «Знахідки» M1).
 * Це ще **не** перевірені дані: до домену вони потрапляють лише через TabValidator (ADR-0004).
 * @typedef {Omit<import('../domain/tab-schema.js').Tab, 'id' | 'sourceHash'>} ParsedTab
 */

/**
 * Попередження: таб розібрано, але щось варто показати людині на екрані перевірки (M6).
 * `bar` — номер такту (`Bar.index`), якщо попередження стосується такту.
 * @typedef {{ code: string, message: string, bar?: number }} ParseWarning
 */

/**
 * - `tab` — таб розібрано (можливо, з попередженнями);
 * - `not-a-tab` — файл прочитано, але табу в ньому немає (spec F2: зберегти як вкладення);
 * - `unreadable` — файл не вдалося прочитати (пошкоджений, зашифрований, не той формат).
 * @typedef {{ kind: 'tab', tab: ParsedTab, warnings: ParseWarning[] }
 *   | { kind: 'not-a-tab', message: string }
 *   | { kind: 'unreadable', message: string }} ParseResult
 */

/**
 * @typedef {{ parse(bytes: Uint8Array): Promise<ParseResult> }} TabSource
 */

export {};
