// Мінімальні перевірки для контрактних тестів. Без node:assert, бо ті самі випадки
// запускаються і в Node, і в Chrome (e2e/storage.spec.js).

/**
 * Значення з відсортованими ключами об'єктів — щоб порівняння не залежало від порядку полів.
 * @param {unknown} value
 * @returns {unknown}
 */
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical(/** @type {Record<string, unknown>} */ (value)[key])]),
    );
  }
  return value;
}

/** @param {unknown} value */
const show = (value) => (value === undefined ? 'undefined' : JSON.stringify(canonical(value)));

/**
 * Глибока рівність для JSON-подібних даних (і `undefined`).
 * @param {unknown} actual
 * @param {unknown} expected
 * @param {string} message
 */
export function equal(actual, expected, message) {
  if (show(actual) !== show(expected)) {
    throw new Error(`${message}: отримано ${show(actual)}, очікувалось ${show(expected)}`);
  }
}

/**
 * @param {() => Promise<unknown>} action
 * @param {string} errorName очікуване `error.name` (`ConstraintError`, `TypeError`)
 * @param {string} message
 */
export async function rejects(action, errorName, message) {
  try {
    await action();
  } catch (error) {
    const name = /** @type {Error} */ (error).name;
    if (name !== errorName) {
      throw new Error(`${message}: помилка ${name}, очікувалась ${errorName}`, { cause: error });
    }
    return;
  }
  throw new Error(`${message}: очікувалась помилка ${errorName}`);
}

/**
 * @param {Blob | undefined} blob
 * @returns {Promise<number[] | undefined>}
 */
export async function bytesOf(blob) {
  return blob === undefined ? undefined : [...new Uint8Array(await blob.arrayBuffer())];
}
