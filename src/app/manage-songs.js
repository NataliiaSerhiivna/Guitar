// Сервіс ManageSongs: бібліотека пісень (spec F1, F4). Єдиний записувач сховища `songs` (ADR-0003, ADR-0018):
// ImportTab додає пісню через цей сервіс, а не через SongWriter (ADR-0019).
// Пошук, фільтр і сортування — чиста функція `selectSongs`: пісень одиниці сотень (storage.js, SongReader.list).

/** @typedef {import('../domain/records.js').Song} Song */
/** @typedef {Song['status']} SongStatus */

/**
 * Статуси пісні (spec F1) у порядку життєвого шляху: завантажено → вчу зараз → вивчено.
 * Порядок масиву — порядок у фільтрі й списках вибору.
 */
export const SONG_STATUSES = /** @type {readonly SongStatus[]} */ (Object.freeze(['imported', 'learning', 'learned']));

/** Статус щойно імпортованої пісні: вона в бібліотеці, але її ще не вчать. */
export const NEW_SONG_STATUS = /** @type {SongStatus} */ ('imported');

/** Найдовша назва чи виконавець. */
export const MAX_TEXT_LENGTH = 200;

/** @typedef {{ field: 'title' | 'artist' | 'status' | 'level', message: string }} FieldError */

/**
 * Правила полів пісні як таблиця: поле → перевірка (повертає повідомлення або `null`).
 * Поля, яких немає в `fields`, не перевіряються: так та сама таблиця служить і для `update`.
 * @type {Record<FieldError['field'], (value: unknown) => string | null>}
 */
const FIELD_RULES = {
  title: (v) =>
    typeof v !== 'string' || v.trim() === ''
      ? 'Назва не може бути порожньою'
      : v.trim().length > MAX_TEXT_LENGTH
        ? `Назва довша за ${MAX_TEXT_LENGTH} символів`
        : null,
  artist: (v) =>
    typeof v !== 'string'
      ? 'Виконавець має бути рядком'
      : v.trim().length > MAX_TEXT_LENGTH
        ? `Виконавець довший за ${MAX_TEXT_LENGTH} символів`
        : null,
  status: (v) => (SONG_STATUSES.includes(/** @type {SongStatus} */ (v)) ? null : `Статус має бути одним із: ${SONG_STATUSES.join(', ')}`),
  level: (v) => (v === undefined || (Number.isInteger(v) && Number(v) >= 1 && Number(v) <= 100) ? null : 'Рівень — ціле 1…100 або немає'),
};

/**
 * Помилки в полях пісні, усі разом. Перевіряються лише наявні поля.
 * @param {Partial<Record<FieldError['field'], unknown>>} fields
 * @returns {FieldError[]}
 */
export function songFieldErrors(fields) {
  return /** @type {FieldError['field'][]} */ (Object.keys(FIELD_RULES))
    .filter((field) => field in fields)
    .flatMap((field) => {
      const message = FIELD_RULES[field](fields[field]);
      return message === null ? [] : [{ field, message }];
    });
}

/** @param {string} s */
const fold = (s) => s.toLocaleLowerCase('uk');
/** @param {Song} a @param {Song} b */
const byTitle = (a, b) => a.title.localeCompare(b.title, 'uk') || a.id.localeCompare(b.id);

/**
 * Сортування бібліотеки: назва → порівняння. За рівнем — від легших; вкладення (без рівня) у кінці.
 * @type {Readonly<Record<string, (a: Song, b: Song) => number>>}
 */
export const SONG_SORTS = Object.freeze({
  title: byTitle,
  level: (a, b) => (a.level ?? Infinity) - (b.level ?? Infinity) || byTitle(a, b),
  added: (a, b) => b.createdAt - a.createdAt || byTitle(a, b),
});

/**
 * @typedef {{ query?: string, status?: SongStatus | 'all', sort?: keyof typeof SONG_SORTS }} SongQuery
 */

/**
 * Пошук за назвою або виконавцем (без урахування регістру), фільтр за статусом, сортування (spec F4).
 * @param {Song[]} songs
 * @param {SongQuery} [query]
 * @returns {Song[]} новий масив
 */
export function selectSongs(songs, { query = '', status = 'all', sort = 'title' } = {}) {
  const needle = fold(query.trim());
  if (!Object.hasOwn(SONG_SORTS, sort)) throw new RangeError(`Невідоме сортування: ${sort}`);
  const compare = SONG_SORTS[sort];
  return songs
    .filter((s) => status === 'all' || s.status === status)
    .filter((s) => needle === '' || fold(s.title).includes(needle) || fold(s.artist).includes(needle))
    .sort(compare);
}

/**
 * Помилка неправильних полів пісні; `errors` — усі разом.
 */
export class SongFieldsError extends Error {
  /** @param {FieldError[]} errors */
  constructor(errors) {
    super(errors.map((e) => e.message).join('; '));
    this.name = 'SongFieldsError';
    this.errors = errors;
  }
}

/**
 * @param {{
 *   songs: import('../ports/storage.js').Store<import('../ports/storage.js').SongReader, import('../ports/storage.js').SongWriter>,
 *   clock: import('../ports/system.js').Clock,
 *   ids: import('../ports/system.js').IdGenerator,
 * }} deps
 */
export function createManageSongs({ songs, clock, ids }) {
  /** @param {Partial<Record<FieldError['field'], unknown>>} fields */
  const assertFields = (fields) => {
    const errors = songFieldErrors(fields);
    if (errors.length) throw new SongFieldsError(errors);
  };

  return {
    /**
     * Нова пісня. `id` і `createdAt` дає сервіс.
     * @param {{ title: string, artist: string, status: SongStatus, level?: number, tabId?: string, sourceFileId: string }} fields
     * @returns {Promise<Song>}
     */
    async add({ title, artist, status, level, tabId, sourceFileId }) {
      assertFields({ title, artist, status, level });
      /** @type {Song} */
      const song = { id: ids.newId(), title: title.trim(), artist: artist.trim(), status, sourceFileId, createdAt: clock.now() };
      if (level !== undefined) song.level = level;
      if (tabId !== undefined) song.tabId = tabId;
      await songs.writer.put(song);
      return song;
    },

    /**
     * Змінює назву, виконавця, статус або рівень. `level: undefined` прибирає рівень (таб став вкладенням).
     * @param {string} id
     * @param {Partial<Pick<Song, 'title' | 'artist' | 'status' | 'level'>>} patch
     * @returns {Promise<Song>}
     */
    async update(id, patch) {
      assertFields(patch);
      const song = await songs.reader.get(id);
      if (!song) throw new RangeError(`Пісні ${id} немає`);
      if (patch.title !== undefined) song.title = patch.title.trim();
      if (patch.artist !== undefined) song.artist = patch.artist.trim();
      if (patch.status !== undefined) song.status = patch.status;
      if ('level' in patch) {
        if (patch.level === undefined) delete song.level;
        else song.level = patch.level;
      }
      await songs.writer.put(song);
      return song;
    },

    /** @param {string} id */
    get: (id) => songs.reader.get(id),

    /**
     * Пісня, створена з цього оригіналу (`{sourceHash}.{ext}`), якщо є.
     * @param {string} sourceFileId
     */
    async findBySourceFile(sourceFileId) {
      return (await songs.reader.list()).find((s) => s.sourceFileId === sourceFileId);
    },

    /** @param {SongQuery} [query] */
    list: async (query) => selectSongs(await songs.reader.list(), query),
  };
}

/** @typedef {ReturnType<typeof createManageSongs>} ManageSongs */
