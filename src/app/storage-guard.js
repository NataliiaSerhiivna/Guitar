// Захист сховища від очищення браузером (M13, ADR-0001, ADR-0029). Таби, записи гри й журнал живуть лише
// в IndexedDB і OPFS цього браузера, а без `persist()` Chrome може стерти їх, коли місця на диску мало.
// Захист просимо під час запуску; відмова — не помилка: застосунок працює, лише рядок у бічній панелі
// каже, що дані не захищені.

/** @typedef {'persisted' | 'denied'} StorageProtection */

/** @param {{ persistence: import('../ports/system.js').StoragePersistence }} deps */
export function createStorageGuard({ persistence }) {
  /** @type {Promise<StorageProtection> | null} */
  let protecting = null;

  return {
    /**
     * Чи захищене сховище; якщо ні — попросити захист. Уже захищене — `persist` не викликається.
     * «Прочитати → попросити» робиться раз на сервіс: одночасні виклики отримують той самий результат
     * (CLAUDE.md, правило 11). Помилка API — ще раз при наступному виклику.
     * @returns {Promise<StorageProtection>}
     */
    protect() {
      protecting ??= (async () => {
        if (await persistence.persisted()) return /** @type {const} */ ('persisted');
        return (await persistence.persist()) ? 'persisted' : 'denied';
      })().catch((error) => {
        protecting = null;
        throw error;
      });
      return protecting;
    },
  };
}

/** @typedef {ReturnType<typeof createStorageGuard>} StorageGuardService */
