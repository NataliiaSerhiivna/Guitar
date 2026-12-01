// Порт TabValidator (ADR-0012): перевірка сирого табу від парсера до потрапляння в домен.
// Лише контракт (JSDoc-типи). Реалізація — src/adapters/ajv-tab-validator.js.

/**
 * Одна помилка перевірки у нашому форматі, а не у форматі бібліотеки.
 * `path` — JSON Pointer на поле з помилкою (`''` — корінь), наприклад `/bars/0/events/2/notes/0/fret`.
 * @typedef {{ path: string, message: string }} ValidationError
 */

/**
 * Результат перевірки. При `ok: false` у `errors` **всі** знайдені помилки, а не перша.
 * @typedef {{ ok: true, tab: import('../domain/tab-schema.js').Tab }
 *   | { ok: false, errors: ValidationError[] }} ValidationResult
 */

/**
 * @typedef {{ validate(raw: unknown): ValidationResult }} TabValidator
 */

export {};
