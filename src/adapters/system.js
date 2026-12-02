// Адаптери портів середовища (src/ports/system.js): WebCrypto, годинник, календар (Intl), id, Web Locks,
// таймер, журнал (console), постійне сховище (StorageManager). `crypto`, `Date`, `Intl` і таймери є і в браузері,
// і в Node 22, тож сервіси в Node тестуються на цих самих адаптерах; Web Locks і persist() — лише браузер.

/** @returns {import('../ports/system.js').Hasher} */
export function createWebCryptoHasher() {
  return {
    async sha256(bytes) {
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
    },
  };
}

/** @returns {import('../ports/system.js').Clock} */
export const createSystemClock = () => ({ now: () => Date.now() });

/**
 * Календар через Intl: день у часовому поясі `timeZone` (без нього — поясі системи браузера).
 * Intl сам бере зсув від UTC для кожного моменту, тож перехід на літній час межу доби не зсуває (ADR-0026).
 * @param {string} [timeZone] назва з бази IANA, наприклад `Europe/Kyiv`
 * @returns {import('../ports/system.js').Calendar}
 */
export function createIntlCalendar(timeZone) {
  const format = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  return {
    dayOf(at) {
      const parts = Object.fromEntries(format.formatToParts(at).map((p) => [p.type, p.value]));
      return `${parts.year}-${parts.month}-${parts.day}`;
    },
  };
}

/** @returns {import('../ports/system.js').IdGenerator} */
export const createRandomIds = () => ({ newId: () => crypto.randomUUID() });

/** За скільки має взятися позначка «живий», мс: імена унікальні, тож у нормі — одразу (ADR-0028). */
export const LOCK_TIMEOUT_MS = 5000;

/**
 * Позначки «запис живий» на Web Locks (M12, ADR-0028). Лише браузер: у Node 22 `navigator.locks` немає,
 * там — src/adapters/memory/memory-locks.js. Замок тримається, поки не виконано проміс у колбеку `request`,
 * а браузер відпускає його сам, коли вкладку закрито. Не взявся за `timeoutMs` (сигнал скасовує запит) чи
 * менеджер замків відмовив — `hold` відхиляється, а не чекає вічно (`/code-review` M12).
 * @param {{ timeoutMs?: number }} [options]
 * @returns {import('../ports/recorder.js').LiveLocks}
 */
export function createWebLocks({ timeoutMs = LOCK_TIMEOUT_MS } = {}) {
  return {
    hold(name) {
      return new Promise((held, failed) => {
        navigator.locks
          .request(name, { signal: AbortSignal.timeout(timeoutMs) }, () => new Promise((release) => held(() => release(undefined))))
          .catch(failed);
      });
    },
    async isHeld(name) {
      const { held = [] } = await navigator.locks.query();
      return held.some((lock) => lock.name === name);
    },
    async heldWithPrefix(prefix) {
      const { held = [] } = await navigator.locks.query();
      return [...new Set(held.map((lock) => lock.name ?? '').filter((name) => name.startsWith(prefix)))];
    },
    // Узяти позначку й одразу відпустити: менеджер замків дасть її, лише коли попередній власник відпустить
    // (закінчив запис чи закрив вкладку). Ніхто, крім Record, ці імена не бере, тож запису це не заважає.
    async released(name) {
      await navigator.locks.request(name, async () => {});
    },
  };
}

/** Таймер на `setTimeout` (порт Timer). @returns {import('../ports/system.js').Timer} */
export const createTimer = () => ({ after: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) });

/** Журнал у консоль браузера (порт Logger). @returns {import('../ports/system.js').Logger} */
export const createConsoleLogger = () => ({ warn: (message, error) => console.warn(message, error) });

/**
 * Захист сховища через `navigator.storage` (порт StoragePersistence, ADR-0029). Без API (старий браузер,
 * не захищений контекст) — `false`: застосунок працює, лише дані не захищені від очищення.
 * @returns {import('../ports/system.js').StoragePersistence}
 */
export function createStoragePersistence() {
  const storage = navigator.storage;
  return {
    persisted: async () => (typeof storage?.persisted === 'function' ? storage.persisted() : false),
    persist: async () => (typeof storage?.persist === 'function' ? storage.persist() : false),
  };
}
