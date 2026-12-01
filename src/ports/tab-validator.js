// Порт TabValidator (ADR-0012, ADR-0013): перевірка сирого табу від парсера до потрапляння в домен.
// Лише контракт (JSDoc-типи). Реалізація — src/adapters/ajv-tab-validator.js.

/**
 * Формат помилки визначено в домені, бо його повертає й доменна функція checkTabInvariants.
 * @typedef {import('../domain/tab-schema.js').ValidationError} ValidationError
 */

/**
 * Результат перевірки. `ok: true` — форма правильна (схема) **і** виконуються інваріанти (ADR-0013).
 * При `ok: false` у `errors` усі помилки етапу, на якому перевірка зупинилась: спершу схема, потім інваріанти.
 * @typedef {{ ok: true, tab: import('../domain/tab-schema.js').Tab }
 *   | { ok: false, errors: ValidationError[] }} ValidationResult
 */

/**
 * @typedef {{ validate(raw: unknown): ValidationResult }} TabValidator
 */

export {};
