// Адаптери портів середовища (src/ports/system.js): WebCrypto і системний годинник.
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

/** @returns {import('../ports/system.js').IdGenerator} */
export const createRandomIds = () => ({ newId: () => crypto.randomUUID() });
