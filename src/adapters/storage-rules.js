// Спільні правила адаптерів сховищ, щоб реалізації в пам'яті й браузерні поводились однаково
// (контракт — src/ports/storage.js, перевірка — test/contracts/).

const FORBIDDEN_NAMES = new Set(['', '.', '..']);

/**
 * Тимчасовий файл браузера, а не файл застосунку: Chrome пише через `createWritable` у `{ім'я}.crswap` і на
 * `close()` підміняє ним оригінал. Поки дописування триває, swap-файл видно в теці, а мить потому він зникає —
 * читання кидає `NotFoundError`, а відновлення записів вважало б його сиротою й видалило посеред чужого запису
 * (знайдено зондом після M13; plan.md «Знахідки»). У список файлів сховища такі не потрапляють.
 * @param {string} name
 */
export const isBrowserTempFile = (name) => name.endsWith('.crswap');

/**
 * Ім'я файлу в папці OPFS: без шляхів. OPFS сам відкидає `/`, але адаптер у пам'яті — ні,
 * тож перевіряємо однаково для обох до звернення до сховища.
 * @param {unknown} name
 * @returns {asserts name is string}
 */
export function assertFileName(name) {
  if (typeof name !== 'string' || FORBIDDEN_NAMES.has(name) || /[/\\]/.test(name)) {
    throw new TypeError(`Неприпустиме ім'я файлу: ${JSON.stringify(name)}`);
  }
}

/** @type {Record<'string' | 'number' | 'boolean', (value: unknown) => boolean>} */
const KEY_TYPES = {
  string: (value) => typeof value === 'string',
  // NaN і ±Infinity: IndexedDB не прийме NaN як ключ, а нескінченність — не час.
  number: (value) => Number.isFinite(value),
  boolean: (value) => typeof value === 'boolean',
};

/**
 * Поля, за якими сховище шукає і впорядковує записи: первинний ключ і поля індексів.
 * Без них IndexedDB або відмовляє (`id`), або мовчки не індексує запис, і той зникає зі списків.
 * Тож обидва адаптери перевіряють їх однаково до запису.
 * @type {Record<'tabs' | 'songs' | 'notes' | 'sessions' | 'recordings', Record<string, keyof typeof KEY_TYPES>>}
 */
export const KEY_FIELDS = {
  tabs: { id: 'string', sourceHash: 'string' },
  songs: { id: 'string' },
  notes: { id: 'string', songId: 'string' },
  sessions: { id: 'string', songId: 'string', at: 'number' },
  recordings: { id: 'string', songId: 'string', startedAt: 'number', finalized: 'boolean' },
};

/**
 * Запис без ключового поля чи з полем не того типу — `DOMException` `DataError`, як в IndexedDB.
 * @param {keyof typeof KEY_FIELDS} store
 * @param {unknown} record
 */
export function assertKeys(store, record) {
  for (const [field, type] of Object.entries(KEY_FIELDS[store])) {
    const value = record && typeof record === 'object' ? /** @type {Record<string, unknown>} */ (record)[field] : undefined;
    if (!KEY_TYPES[type](value)) {
      throw new DOMException(`${store}: поле ${field} має бути типу ${type}`, 'DataError');
    }
  }
}

/**
 * Помилка «порушено унікальність», як у IndexedDB.
 * @param {string} message
 */
export const constraintError = (message) => new DOMException(message, 'ConstraintError');

/**
 * Дані для запису у файл → Blob. `new Blob([bytes])` копіює байти, тож зміна масиву після запису
 * не змінює збереженого.
 * @param {Uint8Array | Blob} data
 * @returns {Blob}
 */
export function toBlob(data) {
  if (data instanceof Blob) return data;
  if (data instanceof Uint8Array) return new Blob([data]);
  throw new TypeError('Очікувався Uint8Array або Blob');
}
