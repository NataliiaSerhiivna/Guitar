// Сервіс ManageSongs: бібліотека пісень (spec F1, F4), перегляд пісні з табом і нотатки до фрагментів (F3, F5).
// Єдиний записувач сховищ `songs` і `notes` (ADR-0003, ADR-0018): ImportTab додає пісню через цей сервіс,
// а не через SongWriter (ADR-0019). Таби лише читає (записувач — ImportTab).
// Пошук, фільтр і сортування — чиста функція `selectSongs`: пісень одиниці сотень (storage.js, SongReader.list).

/** @typedef {import('../domain/records.js').Song} Song */
/** @typedef {import('../domain/records.js').FragmentNote} FragmentNote */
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

/** Найдовший текст нотатки. */
export const MAX_NOTE_LENGTH = 2000;

/** @typedef {{ field: 'fromBar' | 'toBar' | 'text', message: string }} NoteFieldError */

/**
 * Правила нотатки як таблиця: поле → перевірка з номерами тактів табу (правило 5 CLAUDE.md).
 * Порядок `fromBar ≤ toBar` перевіряє `noteFieldErrors` окремо: це правило двох полів.
 * @type {Record<NoteFieldError['field'], (value: unknown, bars: ReadonlySet<number>) => string | null>}
 */
const NOTE_RULES = {
  fromBar: (v, bars) => (Number.isInteger(v) && bars.has(Number(v)) ? null : `Такту ${String(v)} немає в табі`),
  toBar: (v, bars) => (Number.isInteger(v) && bars.has(Number(v)) ? null : `Такту ${String(v)} немає в табі`),
  text: (v) =>
    typeof v !== 'string' || v.trim() === ''
      ? 'Текст нотатки не може бути порожнім'
      : v.trim().length > MAX_NOTE_LENGTH
        ? `Нотатка довша за ${MAX_NOTE_LENGTH} символів`
        : null,
};

/**
 * Помилки нотатки, усі разом. `bars` — номери тактів табу пісні (`Bar.index`).
 * @param {{ fromBar: unknown, toBar: unknown, text: unknown }} fields
 * @param {ReadonlySet<number>} bars
 * @returns {NoteFieldError[]}
 */
export function noteFieldErrors(fields, bars) {
  /** @type {NoteFieldError[]} */
  const errors = /** @type {NoteFieldError['field'][]} */ (Object.keys(NOTE_RULES)).flatMap((field) => {
    const message = NOTE_RULES[field](fields[field], bars);
    return message === null ? [] : [{ field, message }];
  });
  if (Number.isInteger(fields.fromBar) && Number.isInteger(fields.toBar) && Number(fields.fromBar) > Number(fields.toBar)) {
    errors.push({ field: 'toBar', message: 'Останній такт не може бути раніше за перший' });
  }
  return errors;
}

/** Нотатки за порядком у табі: за першим тактом, потім за останнім, потім за `id`. @param {FragmentNote} a @param {FragmentNote} b */
const byBars = (a, b) => a.fromBar - b.fromBar || a.toBar - b.toBar || a.id.localeCompare(b.id);

/**
 * Помилка неправильних полів нотатки; `errors` — усі разом.
 */
export class NoteFieldsError extends Error {
  /** @param {NoteFieldError[]} errors */
  constructor(errors) {
    super(errors.map((e) => e.message).join('; '));
    this.name = 'NoteFieldsError';
    this.errors = errors;
  }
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
 *   notes: import('../ports/storage.js').Store<import('../ports/storage.js').NoteReader, import('../ports/storage.js').NoteWriter>,
 *   tabs: import('../ports/storage.js').TabReader,
 *   clock: import('../ports/system.js').Clock,
 *   ids: import('../ports/system.js').IdGenerator,
 * }} deps
 */
export function createManageSongs({ songs, notes, tabs, clock, ids }) {
  /** @param {Partial<Record<FieldError['field'], unknown>>} fields */
  const assertFields = (fields) => {
    const errors = songFieldErrors(fields);
    if (errors.length) throw new SongFieldsError(errors);
  };

  /**
   * Черга всіх записів сервісу (CLAUDE.md, правило 11). `update` і `updateNote` читають → змінюють → пишуть
   * з `await` посередині: без черги дві одночасні зміни однієї пісні (статус і назва) прочитали б ту саму
   * стару копію, і друга затерла б першу. Одна черга на сервіс, а не на запис: записів мало, а так
   * у черзі й `addNote`, що читає таб пісні. Помилка одного запису не зупиняє чергу.
   * @type {Promise<unknown>}
   */
  let queue = Promise.resolve();
  /**
   * @template T
   * @param {() => Promise<T>} work
   * @returns {Promise<T>}
   */
  function serialized(work) {
    const run = queue.then(work);
    queue = run.catch(() => {});
    return run;
  }

  /**
   * Номери тактів табу пісні. Пісні немає — `RangeError`; вкладення без табу — нотаток до нього немає.
   * @param {string} songId
   * @returns {Promise<Set<number>>}
   */
  async function barsOf(songId) {
    const song = await songs.reader.get(songId);
    if (!song) throw new RangeError(`Пісні ${songId} немає`);
    const tab = song.tabId === undefined ? undefined : await tabs.get(song.tabId);
    if (!tab) throw new NoteFieldsError([{ field: 'fromBar', message: 'У пісні немає табу: нотатку прив\'язати нікуди' }]);
    return new Set(tab.bars.map((b) => b.index));
  }

  /**
   * @param {{ fromBar: unknown, toBar: unknown, text: unknown }} fields
   * @param {Set<number>} bars
   */
  const assertNote = (fields, bars) => {
    const errors = noteFieldErrors(fields, bars);
    if (errors.length) throw new NoteFieldsError(errors);
  };

  return {
    /**
     * Нова пісня. `id` і `createdAt` дає сервіс.
     * @param {{ title: string, artist: string, status: SongStatus, level?: number, tabId?: string, sourceFileId: string }} fields
     * @returns {Promise<Song>}
     */
    async add({ title, artist, status, level, tabId, sourceFileId }) {
      assertFields({ title, artist, status, level });
      return serialized(async () => {
        /** @type {Song} */
        const song = { id: ids.newId(), title: title.trim(), artist: artist.trim(), status, sourceFileId, createdAt: clock.now() };
        if (level !== undefined) song.level = level;
        if (tabId !== undefined) song.tabId = tabId;
        await songs.writer.put(song);
        return song;
      });
    },

    /**
     * Змінює назву, виконавця, статус або рівень. `level: undefined` прибирає рівень (таб став вкладенням).
     * @param {string} id
     * @param {Partial<Pick<Song, 'title' | 'artist' | 'status' | 'level'>>} patch
     * @returns {Promise<Song>}
     */
    async update(id, patch) {
      assertFields(patch);
      return serialized(async () => {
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
      });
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

    /**
     * Усе для екрана пісні (F3, F5): пісня, таб (у вкладення — немає) і нотатки за порядком тактів.
     * Пісні немає — `RangeError`.
     * @param {string} id
     * @returns {Promise<{ song: Song, tab: import('../domain/tab-schema.js').Tab | undefined, notes: FragmentNote[] }>}
     */
    async openSong(id) {
      const song = await songs.reader.get(id);
      if (!song) throw new RangeError(`Пісні ${id} немає`);
      const [tab, list] = await Promise.all([song.tabId === undefined ? undefined : tabs.get(song.tabId), notes.reader.listBySong(id)]);
      return { song, tab, notes: list.sort(byBars) };
    },

    /**
     * Нотатки пісні за порядком тактів.
     * @param {string} songId
     */
    listNotes: async (songId) => (await notes.reader.listBySong(songId)).sort(byBars),

    /**
     * Нова нотатка до діапазону тактів. Такти мають бути в табі пісні; помилки полів — `NoteFieldsError`, усі разом.
     * @param {{ songId: string, fromBar: number, toBar: number, text: string }} fields
     * @returns {Promise<FragmentNote>}
     */
    async addNote({ songId, fromBar, toBar, text }) {
      return serialized(async () => {
        assertNote({ fromBar, toBar, text }, await barsOf(songId));
        /** @type {FragmentNote} */
        const note = { id: ids.newId(), songId, fromBar, toBar, text: text.trim() };
        await notes.writer.put(note);
        return note;
      });
    },

    /**
     * Змінює такти й/або текст нотатки, решта лишається. Нотатки немає — `RangeError`.
     * @param {string} id
     * @param {Partial<Pick<FragmentNote, 'fromBar' | 'toBar' | 'text'>>} patch
     * @returns {Promise<FragmentNote>}
     */
    async updateNote(id, patch) {
      return serialized(async () => {
        const note = await notes.reader.get(id);
        if (!note) throw new RangeError(`Нотатки ${id} немає`);
        const next = { ...note, ...patch };
        assertNote(next, await barsOf(note.songId));
        next.text = next.text.trim();
        await notes.writer.put(next);
        return next;
      });
    },

    /**
     * Видаляє нотатку. Неіснуючої — нічого не робить (як `NoteWriter.delete`).
     * @param {string} id
     */
    async deleteNote(id) {
      return serialized(() => notes.writer.delete(id));
    },
  };
}

/** @typedef {ReturnType<typeof createManageSongs>} ManageSongs */
