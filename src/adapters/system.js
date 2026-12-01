// Адаптери портів середовища (src/ports/system.js): WebCrypto, системний годинник, календар (Intl).
// `crypto` і `Date` є і в браузері, і в Node 22, тож сервіси в Node тестуються на цих самих адаптерах.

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
