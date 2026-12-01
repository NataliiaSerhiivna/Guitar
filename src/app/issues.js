// Групування помилок перевірки й попереджень парсера для екрана перевірки імпорту.
// Валідатор повертає всі помилки (ADR-0004), тож систематична помилка парсера дає їх тисячі.
// Як їх показати — рішення UI: групи з кількістю й кількома прикладами (plan.md, «Знахідки» M1, M2).

/** Скільки прикладів показувати в групі. */
export const EXAMPLES_PER_GROUP = 3;

/**
 * Група однакових за змістом повідомлень. `label` — узагальнене повідомлення (без конкретних індексів),
 * `examples` — перші `EXAMPLES_PER_GROUP` повідомлень як є, `count` — скільки всього.
 * @typedef {{ key: string, label: string, count: number, examples: string[] }} IssueGroup
 */

/**
 * Помилка перевірки → ключ групи: шлях без індексів масивів (`/bars/*\/events/*\/notes/*\/string`)
 * і повідомлення без чисел. Так «струна 0 …» у кожній ноті стає однією групою.
 * @param {import('../ports/tab-validator.js').ValidationError} error
 */
const errorKey = (error) => {
  const path = error.path.replace(/\/\d+(?=\/|$)/g, '/*');
  // Числа знеособлюються лише в ключі; підпис — повідомлення першої помилки групи як є,
  // щоб межі («<= 24») і формати не перетворювалися на «#».
  return { key: `${path}|${error.message.replace(/\d+/g, '#')}`, label: `${path || '/'}: ${error.message}` };
};

/**
 * Попередження парсера → ключ групи: код попередження (наприклад, усі `bar-number-mismatch` — одна група).
 * @param {import('../ports/tab-source.js').ParseWarning} warning
 */
const warningKey = (warning) => ({ key: warning.code, label: WARNING_LABELS[warning.code] ?? warning.message });

/** Назви груп попереджень за кодом. Код без назви показується першим повідомленням групи. */
const WARNING_LABELS = Object.freeze({
  'bar-number-mismatch': 'Нумерація тактів за рисками не збігається з надрукованою',
  'tuning-unknown': 'Стрій не розпізнано',
  'pdf-form-xobject': 'Частину графіки PDF не враховано',
});

/**
 * @template T
 * @param {T[]} items
 * @param {(item: T) => { key: string, label: string }} keyOf
 * @param {(item: T) => string} textOf
 * @returns {IssueGroup[]} у порядку першої появи групи
 */
function group(items, keyOf, textOf) {
  /** @type {Map<string, IssueGroup>} */
  const groups = new Map();
  for (const item of items) {
    const { key, label } = keyOf(item);
    const found = groups.get(key) ?? { key, label, count: 0, examples: [] };
    found.count += 1;
    if (found.examples.length < EXAMPLES_PER_GROUP) found.examples.push(textOf(item));
    groups.set(key, found);
  }
  return [...groups.values()];
}

/** @param {import('../ports/tab-validator.js').ValidationError[]} errors */
export const groupErrors = (errors) => group(errors, errorKey, (e) => `${e.path || '/'}: ${e.message}`);

/** @param {import('../ports/tab-source.js').ParseWarning[]} warnings */
export const groupWarnings = (warnings) => group(warnings, warningKey, (w) => w.message);
