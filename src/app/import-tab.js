// Сервіс ImportTab (spec F2, architecture.md «Потоки даних → Імпорт табу»). Два кроки:
//   prepare(file)          → чернетка для екрана перевірки (нічого не записано);
//   confirm(draft, answers) → запис оригіналу, табу й пісні.
// Записувач OPFS `/sources` і IndexedDB `tabs` — лише цей сервіс; пісню додає через ManageSongs (ADR-0003, ADR-0019).
// Дані парсера — зовнішні: до домену (складність) лише через TabValidator (ADR-0004).
import { computeDifficulty, DEFAULT_TIME_SIGNATURE } from '../domain/difficulty.js';
import { groupErrors, groupWarnings } from './issues.js';
import { NEW_SONG_STATUS, songFieldErrors } from './manage-songs.js';

/** @typedef {import('../domain/tab-schema.js').Tab} Tab */
/** @typedef {import('../domain/records.js').Song} Song */
/** @typedef {import('./issues.js').IssueGroup} IssueGroup */

/**
 * Відповіді користувачки з екрана перевірки. `timeSignature` — лише для табу (парсер його не витягує,
 * «Знахідки» M4). `replace` — так на питання «Цей файл уже імпортовано. Замінити таб?».
 * @typedef {{ title: string, artist: string, status: Song['status'], timeSignature?: [number, number], replace?: boolean }} ImportAnswers
 */

/**
 * Чернетка імпорту. `existing` — пісня з цього ж оригіналу, якщо файл уже імпортовано: тоді `defaults`
 * узято з неї (і з її табу), щоб повторний імпорт не стер виправлень з екрана перевірки.
 * Для табу `errors` непорожній — таб не пройшов перевірку, зберегти його не можна.
 * @typedef {{
 *   kind: 'tab' | 'attachment',
 *   fileName: string,
 *   bytes: Uint8Array,
 *   sourceHash: string,
 *   sourceFileId: string,
 *   raw?: Record<string, unknown>,
 *   barCount?: number,
 *   message?: string,
 *   errors: IssueGroup[],
 *   warnings: IssueGroup[],
 *   defaults: ImportAnswers,
 *   existing?: { songId: string, title: string, artist: string },
 * }} ImportDraft
 */

/**
 * @typedef {{ ok: true, song: Song, replaced: boolean }
 *   | { ok: false, reason: 'already-imported' }
 *   | { ok: false, reason: 'invalid-fields', errors: import('./manage-songs.js').FieldError[] }
 *   | { ok: false, reason: 'invalid-tab', errors: IssueGroup[] }} ImportResult
 */

/**
 * Розширення файлу малими літерами, без крапки; `''`, якщо його немає.
 * @param {string} name
 */
export function extensionOf(name) {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/**
 * Назва за замовчуванням — ім'я файлу без розширення: кирилиця в тексті PDF зіпсована (spec).
 * @param {string} name
 */
export const titleFromFileName = (name) => (extensionOf(name) ? name.slice(0, name.lastIndexOf('.')) : name).trim();

/**
 * @param {{
 *   sources: Readonly<Record<string, import('../ports/tab-source.js').TabSource>>,
 *   validator: import('../ports/tab-validator.js').TabValidator,
 *   tabs: import('../ports/storage.js').Store<import('../ports/storage.js').TabReader, import('../ports/storage.js').TabWriter>,
 *   files: import('../ports/storage.js').FileStore,
 *   hasher: import('../ports/system.js').Hasher,
 *   manageSongs: import('./manage-songs.js').ManageSongs,
 * }} deps `sources` — таблиця «розширення → парсер» (у MVP лише `pdf`; ASCII — M3, пропущено)
 */
export function createImportTab({ sources, validator, tabs, files, hasher, manageSongs }) {
  /**
   * Таб із полями, які додає імпорт, і відповідями з екрана перевірки.
   * `id` табу — `sourceHash`: один оригінал — один таб (ADR-0019).
   * @param {Record<string, unknown>} raw
   * @param {[number, number] | undefined} timeSignature
   */
  const withAnswers = (raw, timeSignature) => (timeSignature ? { ...raw, timeSignature } : { ...raw });

  /**
   * Черга `confirm` за `sourceFileId`. Між «чи є вже пісня» і «додати пісню» стоять `await`, тож два
   * одночасні `confirm` того самого файлу (подвійний клік) інакше обидва побачили б «немає» і додали
   * дві пісні — lost update всередині одного записувача (ai-log M5). Другий виклик чекає першого
   * і отримує `already-imported`.
   * @type {Map<string, Promise<unknown>>}
   */
  const queues = new Map();
  /**
   * @template T
   * @param {string} key
   * @param {() => Promise<T>} work
   * @returns {Promise<T>}
   */
  function serialized(key, work) {
    const previous = queues.get(key) ?? Promise.resolve();
    const result = previous.catch(() => {}).then(work);
    const settled = result.catch(() => {});
    queues.set(key, settled);
    settled.then(() => queues.get(key) === settled && queues.delete(key));
    return result;
  }

  return {
    /** Розширення, які вміє імпорт (для `accept` у полі вибору файлу). */
    extensions: Object.keys(sources),

    /**
     * Розбирає файл і готує чернетку. Нічого не записує.
     * @param {{ name: string, bytes: Uint8Array }} file
     * @returns {Promise<ImportDraft | { kind: 'unsupported' | 'unreadable', message: string }>}
     */
    async prepare({ name, bytes }) {
      const ext = extensionOf(name);
      const source = Object.hasOwn(sources, ext) ? sources[ext] : undefined;
      if (!source) {
        return { kind: 'unsupported', message: `Файли .${ext || '?'} не підтримуються. Підтримуються: ${Object.keys(sources).join(', ')}.` };
      }
      const sourceHash = await hasher.sha256(bytes);
      const sourceFileId = `${sourceHash}.${ext}`;
      const parsed = await source.parse(bytes);
      if (parsed.kind === 'unreadable') return { kind: 'unreadable', message: parsed.message };

      const song = await manageSongs.findBySourceFile(sourceFileId);
      const oldTab = song ? await tabs.reader.findBySourceHash(sourceHash) : undefined;
      const existing = song ? { songId: song.id, title: song.title, artist: song.artist } : undefined;
      /** @type {ImportAnswers} */
      const defaults = {
        title: song?.title ?? titleFromFileName(name),
        artist: song?.artist ?? '',
        // Новий імпорт — «завантажено»; повторний зберігає статус наявної пісні.
        status: song?.status ?? NEW_SONG_STATUS,
      };
      const common = { fileName: name, bytes, sourceHash, sourceFileId, existing };

      if (parsed.kind === 'not-a-tab') {
        return { ...common, kind: 'attachment', message: parsed.message, errors: [], warnings: [], defaults };
      }
      defaults.timeSignature = oldTab?.timeSignature ?? [...DEFAULT_TIME_SIGNATURE];
      const raw = { ...parsed.tab, id: sourceHash, sourceHash };
      const checked = validator.validate(withAnswers(raw, defaults.timeSignature));
      return {
        ...common,
        kind: 'tab',
        raw,
        barCount: parsed.tab.bars.length,
        errors: checked.ok ? [] : groupErrors(checked.errors),
        warnings: groupWarnings(parsed.warnings),
        defaults,
      };
    },

    /**
     * Зберігає чернетку. Порядок записів: оригінал → таб → пісня (ADR-0019). Спільної транзакції
     * OPFS і IndexedDB немає, тож після падіння між кроками лишається зайвий файл або таб без пісні,
     * а не пісня без оригіналу; повторний імпорт того самого файлу це доробляє.
     * @param {ImportDraft} draft
     * @param {ImportAnswers} answers
     * @returns {Promise<ImportResult>}
     */
    confirm(draft, answers) {
      return serialized(draft.sourceFileId, () => confirmNow(draft, answers));
    },
  };

  /**
   * @param {ImportDraft} draft
   * @param {ImportAnswers} answers
   * @returns {Promise<ImportResult>}
   */
  async function confirmNow(draft, answers) {
    const fieldErrors = songFieldErrors({ title: answers.title, artist: answers.artist, status: answers.status });
    if (fieldErrors.length) return { ok: false, reason: 'invalid-fields', errors: fieldErrors };

    // Перевіряємо ще раз, а не довіряємо чернетці: між prepare і confirm файл міг бути імпортований.
    const existing = await manageSongs.findBySourceFile(draft.sourceFileId);
    if (existing && !answers.replace) return { ok: false, reason: 'already-imported' };

    /** @type {Tab | undefined} */
    let tab;
    if (draft.kind === 'tab') {
      const checked = validator.validate(withAnswers(/** @type {Record<string, unknown>} */ (draft.raw), answers.timeSignature));
      if (!checked.ok) return { ok: false, reason: 'invalid-tab', errors: groupErrors(checked.errors) };
      tab = checked.tab;
    }
    const level = tab ? computeDifficulty(tab).level : undefined;

    await files.writer.write(draft.sourceFileId, draft.bytes);
    if (tab) await tabs.writer.put(tab);
    const fields = { title: answers.title, artist: answers.artist, status: answers.status, level };
    const song = existing
      ? await manageSongs.update(existing.id, fields)
      : await manageSongs.add({ ...fields, tabId: tab?.id, sourceFileId: draft.sourceFileId });
    return { ok: true, song, replaced: Boolean(existing) };
  }
}

/** @typedef {ReturnType<typeof createImportTab>} ImportTab */
