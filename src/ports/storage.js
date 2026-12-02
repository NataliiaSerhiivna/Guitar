// Порти сховищ (ADR-0002, ADR-0003, ADR-0018). Лише контракти (JSDoc-типи).
// Кожне сховище — пара окремих об'єктів { reader, writer }. Записувача отримує лише сервіс-власник
// (таблиця «Сховища» в architecture.md), решта — читача. Читач не має методів запису, записувач — читання.
//
// Спільні правила для всіх реалізацій (перевіряє test/contracts/):
// - записується і читається **копія**: зміна об'єкта після `put` чи після читання не змінює збереженого;
// - чого немає — `undefined`, а не помилка;
// - запис без ключового поля чи з полем не того типу (`id`, поля індексів: `sourceHash`, `songId`, `at`,
//   `startedAt`, `finalized`; числа — скінченні) — `DOMException` `DataError`, нічого не записано;
// - порядок списків визначено нижче для кожного методу, щоб адаптери в пам'яті й IndexedDB збігалися.
// Реалізації: src/adapters/memory/ (Node, тести сервісів), src/adapters/indexeddb/, src/adapters/opfs/.

/**
 * @template R, W
 * @typedef {{ reader: R, writer: W }} Store
 */

// ---- Таби: IndexedDB `tabs`, записувач — ImportTab ----

/**
 * `findBySourceHash` — таб, розібраний з оригіналу з цим SHA-256. Один оригінал — один таб.
 * @typedef {{
 *   get(id: string): Promise<import('../domain/tab-schema.js').Tab | undefined>,
 *   findBySourceHash(sourceHash: string): Promise<import('../domain/tab-schema.js').Tab | undefined>,
 * }} TabReader
 */

/**
 * `put` додає або замінює таб за `id`. Таб має бути вже перевірений (TabValidator, ADR-0004):
 * сховище форму не перевіряє. Другий таб з тим самим `sourceHash`, але іншим `id` —
 * відмова з `DOMException` `ConstraintError`.
 * @typedef {{ put(tab: import('../domain/tab-schema.js').Tab): Promise<void> }} TabWriter
 */

// ---- Пісні: IndexedDB `songs`, записувач — ManageSongs ----

/**
 * `list` — усі пісні за зростанням `id`. Пошук і фільтр (F4) — у сервісі: пісень одиниці сотень.
 * @typedef {{
 *   get(id: string): Promise<import('../domain/records.js').Song | undefined>,
 *   list(): Promise<import('../domain/records.js').Song[]>,
 * }} SongReader
 */

/**
 * Лише `put`: видалення пісні в MVP немає (ADR-0018, «Знахідки» в plan.md).
 * @typedef {{ put(song: import('../domain/records.js').Song): Promise<void> }} SongWriter
 */

// ---- Нотатки: IndexedDB `notes`, записувач — ManageSongs ----

/**
 * `listBySong` — за зростанням `id`.
 * @typedef {{
 *   get(id: string): Promise<import('../domain/records.js').FragmentNote | undefined>,
 *   listBySong(songId: string): Promise<import('../domain/records.js').FragmentNote[]>,
 * }} NoteReader
 */

/**
 * `delete` неіснуючої нотатки — не помилка.
 * @typedef {{
 *   put(note: import('../domain/records.js').FragmentNote): Promise<void>,
 *   delete(id: string): Promise<void>,
 * }} NoteWriter
 */

// ---- Журнал занять: IndexedDB `sessions`, записувач — Practice (ADR-0008) ----

/**
 * Обидва списки — за часом `at`, за однакового часу — за `id`.
 * @typedef {{
 *   listBySong(songId: string): Promise<import('../domain/records.js').SessionEvent[]>,
 *   listAll(): Promise<import('../domain/records.js').SessionEvent[]>,
 * }} SessionLogReader
 */

/**
 * Лише додавання. Подія з `id`, що вже є, — відмова з `DOMException` `ConstraintError`, а не заміна.
 * @typedef {{ append(event: import('../domain/records.js').SessionEvent): Promise<void> }} SessionLogWriter
 */

// ---- Метадані записів: IndexedDB `recordings`, записувач — Record ----

/**
 * `listBySong` — за `startedAt`, за однакового часу — за `id`.
 * `listUnfinalized` — записи з `finalized: false` за зростанням `id` (відновлення при запуску, F17).
 * @typedef {{
 *   get(id: string): Promise<import('../domain/records.js').Recording | undefined>,
 *   listBySong(songId: string): Promise<import('../domain/records.js').Recording[]>,
 *   listUnfinalized(): Promise<import('../domain/records.js').Recording[]>,
 * }} RecordingReader
 */

/**
 * @typedef {{
 *   put(recording: import('../domain/records.js').Recording): Promise<void>,
 *   delete(id: string): Promise<void>,
 * }} RecordingWriter
 */

// ---- Налаштування: IndexedDB `settings`, записувач — ManageSettings (ADR-0022) ----

/**
 * Один запис налаштувань застосунку. `get` повертає збережене як є (може бути неповним чи
 * зі старими полями) або `undefined`, якщо нічого не збережено; повні налаштування з нього
 * робить доменна `withDefaults`.
 * @typedef {{ get(): Promise<Partial<import('../domain/settings.js').Settings> | undefined> }} SettingsReader
 */

/**
 * `put` повністю замінює збережені налаштування. Значення має бути вже перевірене (`settingsErrors`):
 * сховище форму не перевіряє.
 * @typedef {{ put(settings: import('../domain/settings.js').Settings): Promise<void> }} SettingsWriter
 */

// ---- Файли: OPFS, одна папка — одне сховище (`/sources` — ImportTab, `/recordings` — Record, ADR-0028) ----

/**
 * Ім'я файлу — без `/` і `\`, не `.` чи `..`, не порожнє; інакше `TypeError`.
 * `read` повертає знімок байтів: подальші write/append/delete його не змінюють і не ламають.
 * `list` — імена файлів за зростанням.
 * @typedef {{
 *   read(name: string): Promise<Blob | undefined>,
 *   exists(name: string): Promise<boolean>,
 *   list(): Promise<string[]>,
 * }} FileReader
 */

/**
 * - `write` створює або повністю перезаписує файл;
 * - `append` дописує частину в кінець (файлу немає — створює). Кожен виклик — окремий завершений запис:
 *   коли проміс виконано, частина вже у файлі, окремого «закрити» немає. Тож при падінні вкладки
 *   губиться щонайбільше частина, яку саме дописували (F17, M12);
 * - виклики з одним іменем виконуються в порядку викликів, навіть без `await` між ними;
 * - `delete` неіснуючого файлу — не помилка.
 * @typedef {{
 *   write(name: string, data: Uint8Array | Blob): Promise<void>,
 *   append(name: string, chunk: Uint8Array | Blob): Promise<void>,
 *   delete(name: string): Promise<void>,
 * }} FileWriter
 */

/**
 * Усі сховища IndexedDB разом: так їх повертають адаптери (одна БД — одна фабрика).
 * @typedef {{
 *   tabs: Store<TabReader, TabWriter>,
 *   songs: Store<SongReader, SongWriter>,
 *   notes: Store<NoteReader, NoteWriter>,
 *   sessions: Store<SessionLogReader, SessionLogWriter>,
 *   recordings: Store<RecordingReader, RecordingWriter>,
 *   settings: Store<SettingsReader, SettingsWriter>,
 * }} RecordStores
 */

/** @typedef {Store<FileReader, FileWriter>} FileStore */

export {};
