// Сервіс ManageSettings (ADR-0022): єдиний записувач сховища `settings` (ADR-0003, ADR-0018).
// Окремий сервіс, а не тюнер: налаштування (A4) читатиме й режим «слухаю» (M10), тож вони не належать тюнеру.
import { settingsErrors, withDefaults } from '../domain/settings.js';

/** Помилка неправильних налаштувань; `errors` — усі разом. */
export class SettingsError extends Error {
  /** @param {{ field: string, message: string }[]} errors */
  constructor(errors) {
    super(errors.map((e) => e.message).join('; '));
    this.name = 'SettingsError';
    this.errors = errors;
  }
}

/**
 * @param {{
 *   settings: import('../ports/storage.js').Store<import('../ports/storage.js').SettingsReader, import('../ports/storage.js').SettingsWriter>,
 * }} deps
 */
export function createManageSettings({ settings }) {
  /** @returns {Promise<import('../domain/settings.js').Settings>} */
  const get = async () => withDefaults(await settings.reader.get());

  /**
   * Черга змін: кожне `update` читає → зливає → пише лише після попереднього (CLAUDE.md, правило 11).
   * Без неї дві швидкі зміни (A4 і стрій) читали б ті самі старі налаштування, і друга затерла б першу.
   * Помилка одного запису не зупиняє чергу.
   * @type {Promise<unknown>}
   */
  let queue = Promise.resolve();

  return {
    /** Повні налаштування: збережене, доповнене значеннями за замовчуванням. */
    get,

    /**
     * Змінює вказані поля, решта лишається. Неправильні поля — `SettingsError`, нічого не записано.
     * @param {Partial<import('../domain/settings.js').Settings>} patch
     */
    async update(patch) {
      const errors = settingsErrors(patch);
      if (errors.length) throw new SettingsError(errors);
      const run = queue.then(async () => {
        const next = { ...(await get()), ...patch };
        await settings.writer.put(next);
        return next;
      });
      queue = run.catch(() => {});
      return run;
    },
  };
}

/** @typedef {ReturnType<typeof createManageSettings>} ManageSettings */
