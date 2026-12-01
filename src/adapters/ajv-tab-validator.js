// Адаптер порту TabValidator на ajv (ADR-0012). Єдине місце в коді, що знає про ajv.
// Після схеми перевіряє інваріанти доменною функцією (ADR-0013).
import Ajv2020 from 'ajv/dist/2020.js';
import { TAB_SCHEMA } from '../domain/tab-schema.js';
import { checkTabInvariants } from '../domain/tab-invariants.js';

/** @typedef {import('../ports/tab-validator.js').TabValidator} TabValidator */
/** @typedef {import('../ports/tab-validator.js').ValidationError} ValidationError */
/** @typedef {import('ajv').ErrorObject} AjvError */

/** Назви типів JSON Schema для повідомлень. */
const TYPE_NAMES = {
  object: "об'єкт",
  array: 'масив',
  string: 'рядок',
  number: 'число',
  integer: 'ціле число',
  boolean: 'логічне значення',
  null: 'null',
};

/**
 * Екранування імені поля для JSON Pointer (RFC 6901).
 * @param {string} key
 */
const pointerToken = (key) => key.replace(/~/g, '~0').replace(/\//g, '~1');

/**
 * Як перекласти помилку ajv у нашу: ключове слово → (помилка) → {path?, message}.
 * Якщо `path` не вказано, береться `instancePath` помилки. `null` — помилку пропустити.
 * @type {Record<string, (e: AjvError) => { path?: string, message: string } | null>}
 */
const TRANSLATIONS = {
  required: (e) => ({
    path: `${e.instancePath}/${pointerToken(e.params.missingProperty)}`,
    message: "обов'язкове поле відсутнє",
  }),
  additionalProperties: (e) => ({
    path: `${e.instancePath}/${pointerToken(e.params.additionalProperty)}`,
    message: 'невідоме поле',
  }),
  type: (e) => ({ message: `має бути: ${TYPE_NAMES[e.params.type] ?? e.params.type}` }),
  minimum: (e) => ({ message: `має бути ${e.params.comparison} ${e.params.limit}` }),
  maximum: (e) => ({ message: `має бути ${e.params.comparison} ${e.params.limit}` }),
  exclusiveMinimum: (e) => ({ message: `має бути ${e.params.comparison} ${e.params.limit}` }),
  exclusiveMaximum: (e) => ({ message: `має бути ${e.params.comparison} ${e.params.limit}` }),
  minItems: (e) => ({ message: `має містити щонайменше ${e.params.limit} елем.` }),
  maxItems: (e) => ({ message: `має містити щонайбільше ${e.params.limit} елем.` }),
  minLength: (e) => ({ message: `має містити щонайменше ${e.params.limit} симв.` }),
  pattern: (e) => ({ message: `не відповідає формату ${e.params.pattern}` }),
  enum: (e) => ({ message: `має бути одним із: ${e.params.allowedValues.join(', ')}` }),
  const: (e) => ({ message: `має дорівнювати ${JSON.stringify(e.params.allowedValue)}` }),
  uniqueItems: (e) => ({ message: `елементи ${e.params.j} і ${e.params.i} повторюються` }),
  // Зведена помилка «не пройшла гілка then/else» дублює конкретну помилку з цієї гілки.
  if: () => null,
};

/**
 * @param {AjvError} e
 * @returns {ValidationError[]} порожній масив, якщо помилку пропускаємо
 */
function toValidationErrors(e) {
  const translate = TRANSLATIONS[e.keyword];
  const translated = translate
    ? translate(e)
    : { message: `порушено правило «${e.keyword}»: ${e.message ?? ''}`.trim() };
  if (translated === null) return [];
  const { path = e.instancePath, message } = translated;
  return [{ path, message }];
}

/**
 * Створює валідатор табу. Схема компілюється один раз.
 * Два етапи: спершу схема; лише якщо вона пройшла — інваріанти (ADR-0013), бо вони потребують правильної форми.
 * ajv налаштовано так, щоб не змінювати вхід: без приведення типів, значень за замовчуванням і видалення полів.
 * Повертається копія входу: подальші зміни `raw` не зачеплять уже перевірений `Tab`.
 * @returns {TabValidator}
 */
export function createAjvTabValidator() {
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  const check = ajv.compile(TAB_SCHEMA);
  return {
    validate(raw) {
      if (!check(raw)) {
        return { ok: false, errors: (check.errors ?? []).flatMap(toValidationErrors) };
      }
      const tab = /** @type {import('../domain/tab-schema.js').Tab} */ (structuredClone(raw));
      const violations = checkTabInvariants(tab);
      return violations.length === 0 ? { ok: true, tab } : { ok: false, errors: violations };
    },
  };
}
