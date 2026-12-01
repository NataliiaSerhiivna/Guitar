// Налаштування застосунку (ADR-0022): еталон A4 і стрій тюнера. Чисті функції.
// Записує їх лише ManageSettings; читають тюнер (M8) і режим «слухаю» (M10).

import { DEFAULT_A4 } from './pitch.js';
import { TUNINGS } from './tuner.js';

/** @typedef {{ a4: number, tuningId: import('./tuner.js').TuningId }} Settings */

/** Налаштування, поки користувачка нічого не змінила: A4 = 440 Гц, стандартний стрій (spec F12). */
export const DEFAULT_SETTINGS = /** @type {Readonly<Settings>} */ (Object.freeze({ a4: DEFAULT_A4, tuningId: 'standard' }));

/**
 * Межі A4, Гц. 415 — барокове налаштування (на півтону нижче), 466 — на півтону вище;
 * усе, що поза ними, — помилка введення, а не стрій.
 */
export const A4_RANGE = Object.freeze({ min: 415, max: 466 });

/** @typedef {{ field: keyof Settings, message: string }} SettingsError */

/**
 * Правила полів як таблиця: поле → перевірка (повідомлення або `null`).
 * @type {Record<keyof Settings, (value: unknown) => string | null>}
 */
const RULES = {
  a4: (v) =>
    typeof v === 'number' && Number.isFinite(v) && v >= A4_RANGE.min && v <= A4_RANGE.max
      ? null
      : `A4 — число від ${A4_RANGE.min} до ${A4_RANGE.max} Гц`,
  tuningId: (v) => (typeof v === 'string' && Object.hasOwn(TUNINGS, v) ? null : `Стрій має бути одним із: ${Object.keys(TUNINGS).join(', ')}`),
};

/**
 * Помилки в полях, усі разом. Перевіряються лише наявні поля; невідомі поля — теж помилка.
 * @param {Record<string, unknown>} fields
 * @returns {{ field: string, message: string }[]}
 */
export function settingsErrors(fields) {
  return Object.entries(fields).flatMap(([field, value]) => {
    if (!Object.hasOwn(RULES, field)) return [{ field, message: `Невідоме налаштування: ${field}` }];
    const message = RULES[/** @type {keyof Settings} */ (field)](value);
    return message === null ? [] : [{ field, message }];
  });
}

/**
 * Збережене (можливо, неповне або застаріле) → повні налаштування: кожне поле, якого немає чи яке
 * не проходить правила, береться з `DEFAULT_SETTINGS`. Так нове поле в майбутньому не потребує міграції.
 * @param {unknown} stored
 * @returns {Settings}
 */
export function withDefaults(stored) {
  const source = stored && typeof stored === 'object' ? /** @type {Record<string, unknown>} */ (stored) : {};
  /** @type {Record<string, unknown>} */
  const result = { ...DEFAULT_SETTINGS };
  for (const field of Object.keys(RULES)) {
    if (field in source && RULES[/** @type {keyof Settings} */ (field)](source[field]) === null) result[field] = source[field];
  }
  return /** @type {Settings} */ (result);
}
