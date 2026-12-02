// Сервіс Record (M12, spec F13, F14, F17; ADR-0002, ADR-0028): запис гри частинами, відновлення, список,
// прослуховування, видалення. Єдиний записувач обох сховищ записів: метаданих (IndexedDB `recordings`) і звуку
// (OPFS `/recordings`) — таблиця «Сховища» в architecture.md. Спільної транзакції між ними немає, тож узгодженість
// тримає порядок кроків:
// - старт: дозвіл на мікрофон (до черги) → позначка «живий» → метадані (`finalized: false`) → частини звуку;
// - кожна частина: дописати у файл → оновити `durationMs` у метаданих (збій оновлення — лише в журнал, звук пишеться далі);
// - «Стоп»: дочекатися останньої частини → `finalized: true` → відпустити позначку;
// - запис зупиняється й сам, тим самим «Стоп»: збій дописування (далі писати нема куди) або мікрофон від'єднано;
// - видалення: метадані → файл (падіння між ними лишає сироту, її прибере відновлення).
// Що робити з незавершеними записами при запуску, вирішує доменна `planRecovery`.
// Правило 11: старт, зупинка, відновлення, видалення й список ідуть однією чергою; частини одного запису — своїм
// ланцюжком (їх не чекають, щоб не блокувати решту, але дописуються строго по черзі). Дозвіл на мікрофон браузер
// може питати як завгодно довго, тож його отримують до черги (`/code-review` M12).
import { groupByDay, planRecovery, recordingFile, recordingIdOf } from '../domain/recordings.js';

/** Тип звуку для `<audio>`: Recorder пише webm (порт Recorder). */
const AUDIO_TYPE = 'audio/webm';

/** Спільний початок позначок «запис живий»: за ним видно записи всіх вкладок (ADR-0029). */
const LOCK_PREFIX = 'guitar-diary:recording:';
/** Позначка «запис живий» (порт LiveLocks). @param {string} id */
const lockName = (id) => `${LOCK_PREFIX}${id}`;

/** @param {string} message @param {string} name */
const domError = (message, name) => Object.assign(new Error(message), { name });

/**
 * Результат «Стоп»: `recording` — завершений запис або `null`, якщо не встигло записатися жодної частини
 * (тоді метадані й файл прибрано); `error` — чому запис скінчився не як слід: перша помилка дописування
 * (після неї запис зупинено, збережене — до неї: webm без частини посередині далі не відтворюється),
 * мікрофон від'єднано (`NotReadableError`) або збій вимкнення мікрофона.
 * @typedef {{ recording: import('../domain/records.js').Recording | null, error?: unknown }} RecordResult
 */

/**
 * @param {{
 *   recordings: import('../ports/storage.js').Store<import('../ports/storage.js').RecordingReader, import('../ports/storage.js').RecordingWriter>,
 *   files: import('../ports/storage.js').FileStore,
 *   recorder: import('../ports/recorder.js').Recorder,
 *   locks: import('../ports/recorder.js').LiveLocks,
 *   clock: import('../ports/system.js').Clock,
 *   ids: import('../ports/system.js').IdGenerator,
 *   calendar: import('../ports/system.js').Calendar,
 *   logger: import('../ports/system.js').Logger,
 * }} deps
 */
export function createRecord({ recordings, files, recorder, locks, clock, ids, calendar, logger }) {
  /** @type {Promise<unknown>} */
  let queue = Promise.resolve();
  /**
   * Операції, що читають і змінюють стан записів, — по одній (CLAUDE.md, правило 11).
   * @template T
   * @param {() => Promise<T>} task
   * @returns {Promise<T>}
   */
  const serial = (task) => {
    const run = queue.then(task);
    queue = run.catch(() => {});
    return run;
  };

  /**
   * Поточний запис цієї вкладки.
   * @typedef {{
   *   base: import('../domain/records.js').Recording,
   *   micAt: number,
   *   written: number,
   *   savedMs: number,
   *   chain: Promise<void>,
   *   writeError: unknown,
   *   endError: unknown,
   *   session: import('../ports/recorder.js').RecorderSession,
   *   release: () => void,
   *   stopping: Promise<RecordResult> | null,
   *   onEnded: ((result: RecordResult) => void) | undefined,
   *   endedNotified: boolean,
   * }} Active
   */
  /** @type {Active | null} */
  let active = null;
  /** Скільки `start` ще не завершилися: поки браузер питає мікрофон чи пишуться перші метадані, запис уже «йде». */
  let starting = 0;
  /** @type {(() => void)[]} */
  let idleWaiters = [];
  const busy = () => active !== null || starting > 0;
  /** @returns {Promise<void>} */
  const idle = () => (busy() ? new Promise((resolve) => idleWaiters.push(() => resolve(undefined))) : Promise.resolve());
  /** Запису немає і жоден не починається — будить усіх, хто чекав `idle` (оновлення застосунку, ADR-0029). */
  function notifyIdle() {
    if (busy()) return;
    const waiters = idleWaiters;
    idleWaiters = [];
    for (const wake of waiters) wake();
  }

  /**
   * Незавершені записи, які справді мертві: не цієї вкладки, без позначки «живий» і досі незавершені
   * після перевірки позначки. Перечитування потрібне: інша вкладка могла натиснути «Стоп» між списком
   * і перевіркою — тоді вона вже записала `finalized: true` і відпустила позначку.
   * @param {import('../domain/records.js').Recording[]} candidates
   */
  async function deadOnes(candidates) {
    const dead = [];
    for (const r of candidates) {
      if (r.id === active?.base.id || (await locks.isHeld(lockName(r.id)))) continue;
      const fresh = await recordings.reader.get(r.id);
      if (fresh && !fresh.finalized) dead.push(fresh);
    }
    return dead;
  }

  /** @param {Active} state */
  async function finish(state) {
    /** @type {unknown} */
    let micError;
    try {
      await state.session.stop();
    } catch (error) {
      micError = error;
    }
    const endedAt = clock.now();
    await state.chain;
    const error = state.writeError ?? state.endError ?? micError;
    try {
      if (!state.written) {
        // Жодної частини: порожній запис у списку нікому не потрібен. Файл міг з'явитися порожнім
        // (дописування першої частини зламалося після створення файлу).
        await recordings.writer.delete(state.base.id);
        await files.writer.delete(state.base.file);
        return error ? { recording: null, error } : { recording: null };
      }
      // Після збою дописування у файлі лише частини до нього — і тривалість їхня, а не до «Стоп».
      const durationMs = state.writeError ? state.savedMs : Math.max(0, endedAt - state.micAt);
      const recording = { ...state.base, durationMs, finalized: true };
      await recordings.writer.put(recording);
      return error ? { recording, error } : { recording };
    } finally {
      if (active === state) active = null;
      // Позначку відпускаємо лише після `finalized: true`: інакше відновлення в іншій вкладці побачило б
      // незавершений запис без позначки й завершило б його саме.
      state.release();
      notifyIdle();
    }
  }

  /**
   * Розмір файлу, або `undefined`, якщо його зараз немає: адаптер повернув `undefined` чи кинув `NotFoundError`
   * (OPFS підміняє файл на `close()` дописування). Інші помилки — далі.
   * @param {string} name
   */
  async function sizeIfReadable(name) {
    try {
      return (await files.reader.read(name))?.size;
    } catch (error) {
      if (/** @type {{ name?: unknown } | null} */ (error)?.name === 'NotFoundError') return undefined;
      throw error;
    }
  }

  /** Одна зупинка на запис: і «Стоп», і автостоп отримують той самий результат. @param {Active} state */
  const stopState = (state) => (state.stopping ??= serial(() => finish(state)));

  /**
   * Сам старт (див. `start`): мікрофон, позначка «живий», метадані, частини.
   * @param {string} songId
   * @param {((result: RecordResult) => void) | undefined} onEnded
   * @returns {Promise<{ id: string, startedAt: number }>}
   */
  async function startRecording(songId, onEnded) {
    const mic = await recorder.open();
    try {
      return await serial(async () => {
        if (active) throw domError('Запис уже йде.', 'InvalidStateError');
        const id = ids.newId();
        const release = await locks.hold(lockName(id));
        /** @type {import('../domain/records.js').Recording} */
        const base = { id, songId, startedAt: clock.now(), durationMs: 0, file: recordingFile(id), finalized: false };
        try {
          await recordings.writer.put(base);
        } catch (error) {
          release();
          throw error;
        }
        /** @type {Active} */
        const state = /** @type {any} */ ({
          base, micAt: clock.now(), written: 0, savedMs: 0, chain: Promise.resolve(),
          writeError: undefined, endError: undefined, release, stopping: null, onEnded, endedNotified: false,
        });
        /** @param {Blob} chunk */
        const onChunk = (chunk) => {
          const at = clock.now();
          state.chain = state.chain.then(async () => {
            if (state.writeError) return;
            try {
              await files.writer.append(base.file, chunk);
            } catch (error) {
              // Далі писати нема куди (місце скінчилося, файл недоступний): зупинити запис зараз, а не
              // після «Стоп» — інакше мікрофон і лічильник працюють, а звук губиться (`/code-review` M12).
              state.writeError = error;
              autoStop(state);
              return;
            }
            state.written += 1;
            state.savedMs = Math.max(0, at - state.micAt);
            try {
              await recordings.writer.put({ ...base, durationMs: state.savedMs });
            } catch (error) {
              // Звук у файлі, лише тривалість у метаданих застаріла: «Стоп» чи відновлення її перепише.
              logger.warn(`Тривалість запису ${id} не оновлено`, error);
            }
          });
        };
        try {
          state.session = mic.record(onChunk, (error) => {
            state.endError ??= error;
            autoStop(state);
          });
        } catch (error) {
          await recordings.writer.delete(id).catch(() => {});
          release();
          throw error;
        }
        active = state;
        return { id, startedAt: base.startedAt };
      });
    } catch (error) {
      // Запис не почався — мікрофон більше не потрібен (почався — його вимкне `stop`).
      mic.close();
      throw error;
    }
  }

  /**
   * Запис скінчився сам (збій дописування, мікрофон від'єднано): той самий «Стоп», а результат — у `onEnded`,
   * бо цієї зупинки ніхто не чекає.
   * @param {Active} state
   */
  function autoStop(state) {
    const result = stopState(state);
    if (state.endedNotified) return;
    state.endedNotified = true;
    result.then(
      (r) => state.onEnded?.(r),
      (error) => state.onEnded?.({ recording: null, error }),
    );
  }

  return {
    /**
     * Відновлення при запуску (F17): незавершені записи з непорожнім файлом завершуються (`recovered: true`),
     * без файлу чи з порожнім — видаляються (разом із файлом), файли без метаданих — теж. Записи, що живі в іншій вкладці, не чіпаються.
     * Файли беруться **до** метаданих: файл запису, розпочатого тим часом, уже має метадані.
     */
    recover() {
      return serial(async () => {
        const names = await files.reader.list();
        const all = await recordings.reader.listUnfinalized();
        const allIds = new Set(all.map((r) => r.id));
        const known = [...allIds];
        for (const name of names) {
          const id = recordingIdOf(name);
          if (id !== undefined && !allIds.has(id) && (await recordings.reader.get(id))) known.push(id);
        }
        const dead = await deadOnes(all);
        // Розмір — лише файлів мертвих записів: порожній файл лишається, якщо вкладку закрили посеред першої частини.
        const present = new Set(names);
        /** @type {Record<string, number>} */
        const sizes = {};
        /** Файл був у списку, але зник на мить читання: його саме підміняє браузер (вкладка ще закривається). */
        const unsettled = new Set();
        for (const r of dead) {
          if (!present.has(r.file)) continue;
          const size = await sizeIfReadable(r.file);
          if (size === undefined) unsettled.add(r.id);
          else sizes[r.file] = size;
        }
        // Такий запис лишається незавершеним до наступного запуску: не завершується з невідомим розміром і не
        // видаляється як порожній. Його файл не сирота — id є в `known`.
        const plan = planRecovery({ unfinalized: dead.filter((r) => !unsettled.has(r.id)), files: names, sizes, known });
        for (const r of plan.finalize) await recordings.writer.put(r);
        for (const r of plan.discard) {
          await recordings.writer.delete(r.id);
          await files.writer.delete(r.file);
        }
        for (const name of plan.orphans) await files.writer.delete(name);
        return { finalized: plan.finalize.length, discarded: plan.discard.length, orphans: plan.orphans.length };
      });
    },

    /**
     * Починає запис для пісні. Дозвіл на мікрофон питається до черги: поки браузер чекає відповіді, список,
     * видалення й відновлення не стоять. Другий старт, поки запис іде, — `InvalidStateError` (його мікрофон
     * відпускається). Відмова мікрофона — помилка порту Recorder (`NotAllowedError`…), позначка не взялася —
     * помилка LiveLocks; метаданих тоді не лишається.
     * `onEnded` — результат, якщо запис скінчиться сам (збій дописування, мікрофон від'єднано), а не через `stop`.
     * @param {string} songId
     * @param {{ onEnded?: (result: RecordResult) => void }} [options]
     * @returns {Promise<{ id: string, startedAt: number }>}
     */
    async start(songId, { onEnded } = {}) {
      starting += 1;
      try {
        return await startRecording(songId, onEnded);
      } finally {
        starting -= 1;
        notifyIdle();
      }
    },

    /**
     * Чи йде запис у цій вкладці (або починається: браузер питає мікрофон). Перезавантаження зараз його обірвало б.
     * @returns {boolean}
     */
    busy,

    /**
     * Проміс, що виконується, коли запису немає і жоден не починається (одразу, якщо так уже є). Після нього
     * запис може знову почати користувачка — тож хто збирається перезавантажити сторінку, перевіряє `busy` ще раз.
     * @returns {Promise<void>}
     */
    idle,

    /**
     * Чи йде запис у будь-якій вкладці: тут (`busy`) або в іншій (її позначка «живий» зайнята, ADR-0028).
     * Нову версію застосунку вмикати не можна, поки так: вона перезавантажить усі вкладки (ADR-0029).
     * @returns {Promise<boolean>}
     */
    async busyAnywhere() {
      return busy() || (await locks.heldWithPrefix(LOCK_PREFIX)).length > 0;
    },

    /**
     * Виконується, коли записи, що йшли на момент виклику (тут і в інших вкладках), скінчилися. Новий запис міг
     * початися — тож перевіряти `busyAnywhere` знову.
     * @returns {Promise<void>}
     */
    async idleAnywhere() {
      await idle();
      for (const name of await locks.heldWithPrefix(LOCK_PREFIX)) await locks.released(name);
    },

    /**
     * Зупиняє поточний запис. Повторні й одночасні виклики повертають той самий результат;
     * без запису — `null`.
     * @returns {Promise<RecordResult | null>}
     */
    stop() {
      const state = active;
      return state ? stopState(state) : Promise.resolve(null);
    },

    /** `id` запису, що йде в цій вкладці, або `null`. */
    activeId: () => active?.base.id ?? null,

    /**
     * Завершені записи пісні за днями, найновіші першими (F14). Чекає відновлення й розпочаті зупинки.
     * @param {string} songId
     */
    list(songId) {
      return serial(async () => groupByDay(await recordings.reader.listBySong(songId), calendar.dayOf));
    },

    /**
     * Звук запису для `<audio>`: байти й тип, або `undefined`, якщо файлу немає.
     * @param {string} id
     * @returns {Promise<{ data: Blob, type: string } | undefined>}
     */
    async audio(id) {
      const data = await files.reader.read(recordingFile(id));
      return data && { data, type: AUDIO_TYPE };
    },

    /**
     * Видаляє запис: спершу метадані (запис зникає зі списку), потім файл. Поточний запис видалити не можна.
     * @param {string} id
     */
    delete(id) {
      return serial(async () => {
        if (active?.base.id === id) throw domError('Запис ще йде: спершу зупиніть його.', 'InvalidStateError');
        await recordings.writer.delete(id);
        await files.writer.delete(recordingFile(id));
      });
    },
  };
}

/** @typedef {ReturnType<typeof createRecord>} RecordService */
