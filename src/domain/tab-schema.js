// Модель табу і її JSON Schema (ADR-0004, ADR-0009, ADR-0012).
// Схема — це дані: модуль нічого не імпортує і нічого не перевіряє.
// Перевіряє адаптер за портом TabValidator (src/ports/tab-validator.js).
// Схема — стандартний JSON Schema 2020-12 без розширень конкретної бібліотеки.

/**
 * Прийом гри біля ноти.
 * - `slide` — sl., `hammer` — H, `pull` — P, `bend` — B;
 * - `harmonic` — натуральна флажолетна нота (`<12>`);
 * - `artificial-harmonic` — штучний флажолет (AH);
 * - `mute` — заглушена нота (X);
 * - `parenthesized` — нота в дужках (`(2)`, `(X)`): продовження ліги або ледь чутна нота (ghost).
 *   За текстом PDF їх не розрізнити, тож модель їх не розрізняє (ADR-0015). Грати таку ноту не обов'язково.
 * @typedef {'slide'|'hammer'|'pull'|'bend'|'harmonic'|'artificial-harmonic'|'mute'|'parenthesized'} Technique
 */

/**
 * Одна помилка перевірки табу у нашому форматі, а не у форматі бібліотеки (ADR-0012, ADR-0013).
 * `path` — JSON Pointer на поле з помилкою (`''` — корінь), наприклад `/bars/0/events/2/notes/0/fret`.
 * @typedef {{ path: string, message: string }} ValidationError
 */

/**
 * Нота: струна 1 — найтонша (E4), 6 — найтовща (E2). Лад 0 — відкрита струна.
 * - `fret` можна пропустити лише для заглушеної ноти (`mute`): у табі X часто стоїть без ладу.
 * - `harmonicFret` — `<n>` поруч із цифрою штучного флажолета (`0 <24>`): лад, **на якому звучить**
 *   флажолет, тобто `fret` + 12 / 19 / 24 (фізично палець торкається на 12 / 7 / 5 ладів вище `fret`).
 *   Може бути більшим за `MAX_FRET` (див. `MAX_HARMONIC_FRET`).
 *   Висоту будь-якої ноти рахує лише `notePitch` (src/domain/pitch.js, ADR-0021).
 * @typedef {{ string: number, fret?: number, harmonicFret?: number, techniques: Technique[] }} Note
 */

/**
 * Подія — ноти, що звучать одночасно. `index` — позиція в такті з 0.
 * @typedef {{ index: number, notes: Note[] }} Event
 */

/**
 * Такт. `index` — номер такту, як надруковано в табі (з 1). Порожній такт — пауза.
 * @typedef {{ index: number, events: Event[] }} Bar
 */

/**
 * Розібраний таб. `tuning` — висоти струн у порядку нумерації струн: `tuning[0]` — 1-ша (найтонша),
 * `tuning[5]` — 6-та, наприклад `['E4','B3','G3','D3','A2','E2']`. Тож висота відкритої струни —
 * `tuning[note.string - 1]` (ADR-0016).
 * `sourceHash` — SHA-256 оригінального файлу (hex), за ним знаходиться файл в OPFS.
 * Ритму немає (ADR-0006), тож `tempo` і `timeSignature` — лише довідкові й необов'язкові.
 * `capo` — лад, на якому стоїть каподастр (з позначки «Capo fret n» у PDF). Лади в табі рахуються
 * від капо, тож звучить `tuning + capo + fret`. Немає поля — капо немає.
 * @typedef {{
 *   id: string,
 *   schemaVersion: 1,
 *   sourceHash: string,
 *   tuning: string[],
 *   tempo?: number,
 *   capo?: number,
 *   timeSignature?: [number, number],
 *   bars: Bar[],
 * }} Tab
 */

/** Поточна версія схеми. Змінюється разом зі схемою; старі таби мігруються (ADR-0004). */
export const SCHEMA_VERSION = 1;

/** Значення для `Technique`: одне джерело для схеми й коду. */
export const TECHNIQUES = Object.freeze([
  'slide',
  'hammer',
  'pull',
  'bend',
  'harmonic',
  'artificial-harmonic',
  'mute',
  'parenthesized',
]);

export const STRING_COUNT = 6;
export const MAX_FRET = 24;

/**
 * Найбільше `harmonicFret`. Штучний флажолет звучить на 12, 19 або 24 півтони вище притиснутого
 * ладу `fret` (октава, октава + квінта, дві октави). `fret` буває до 24, тож `<n>` — до 24 + 24 = 48.
 * Над грифом ладів немає, але табулатура пише висоту числом-ладом (`<25>`, `<26>` у «Добрий вечір»).
 */
export const MAX_HARMONIC_FRET = MAX_FRET + 24;

/** Каподастр ставлять на лади 1…MAX_FRET (на практиці до ~12, але схема не вгадує). */
export const MAX_CAPO = MAX_FRET;

/**
 * Заморожує об'єкт разом з усіма вкладеними, щоб спільну схему ніхто не змінив випадково.
 * @template T
 * @param {T} value
 * @returns {T}
 */
function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

/**
 * JSON Schema моделі `Tab`. JSON-сумісний об'єкт (лише рядки, числа, масиви й об'єкти), заморожений.
 * Ключові слова `if`/`then` — стандартні з draft-07, розширень конкретної бібліотеки немає.
 */
export const TAB_SCHEMA = deepFreeze({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'Tab',
  type: 'object',
  additionalProperties: false,
  required: ['id', 'schemaVersion', 'sourceHash', 'tuning', 'bars'],
  properties: {
    id: { type: 'string', minLength: 1 },
    schemaVersion: { const: SCHEMA_VERSION },
    sourceHash: { type: 'string', pattern: '^[0-9a-f]{64}$' },
    tuning: {
      type: 'array',
      minItems: STRING_COUNT,
      maxItems: STRING_COUNT,
      items: { type: 'string', pattern: '^[A-G][#b]?[0-9]$' },
    },
    tempo: { type: 'number', exclusiveMinimum: 0, maximum: 500 },
    capo: { type: 'integer', minimum: 1, maximum: MAX_CAPO },
    timeSignature: {
      type: 'array',
      minItems: 2,
      maxItems: 2,
      prefixItems: [
        { type: 'integer', minimum: 1, maximum: 32 },
        { enum: [1, 2, 4, 8, 16, 32] },
      ],
    },
    bars: { type: 'array', minItems: 1, items: { $ref: '#/$defs/bar' } },
  },
  $defs: {
    bar: {
      type: 'object',
      additionalProperties: false,
      required: ['index', 'events'],
      properties: {
        index: { type: 'integer', minimum: 1 },
        events: { type: 'array', items: { $ref: '#/$defs/event' } },
      },
    },
    event: {
      type: 'object',
      additionalProperties: false,
      required: ['index', 'notes'],
      properties: {
        index: { type: 'integer', minimum: 0 },
        notes: {
          type: 'array',
          minItems: 1,
          maxItems: STRING_COUNT,
          items: { $ref: '#/$defs/note' },
        },
      },
    },
    note: {
      type: 'object',
      additionalProperties: false,
      required: ['string', 'techniques'],
      properties: {
        string: { type: 'integer', minimum: 1, maximum: STRING_COUNT },
        fret: { type: 'integer', minimum: 0, maximum: MAX_FRET },
        harmonicFret: { type: 'integer', minimum: 0, maximum: MAX_HARMONIC_FRET },
        techniques: {
          type: 'array',
          uniqueItems: true,
          items: { enum: [...TECHNIQUES] },
        },
      },
      // Лад обов'язковий для всіх нот, крім заглушених (X без цифри).
      if: { properties: { techniques: { type: 'array', contains: { const: 'mute' } } } },
      // `fret: true` лише називає поле поруч із required (опис — у properties вище); так вимагає строгий режим ajv.
      else: { properties: { fret: true }, required: ['fret'] },
    },
  },
});
