// Сервіс Practice (M11, spec F15; ADR-0008, ADR-0026): спроба «слухаю» → подія в журнал занять.
// Єдиний записувач журналу `sessions` (таблиця «Сховища» в architecture.md, ADR-0003). Обгортає Listen
// (ADR-0025: Listen нічого не записує), як ImportTab обгортає ManageSongs: UI слухає через Practice,
// а коли записувати спробу, вирішує сервіс, а не UI. Що саме записати — доменна `attemptEvent`.
import { summarize } from '../domain/listening.js';
import { attemptEvent, fragmentBars } from '../domain/progress.js';

/**
 * Що сталося з журналом після спроби: `saved` — подію записано, `empty` — записувати нічого
 * (жодної ноти не почуто), `failed` — запис не вдався (`error`), але підсумок спроби є.
 * @typedef {{
 *   summary: import('../domain/listening.js').Summary,
 *   journal: 'saved' | 'empty' | 'failed',
 *   event: import('../domain/records.js').SessionEvent | null,
 *   error?: unknown,
 * }} PracticeResult
 */

/**
 * @typedef {{
 *   expected: import('../domain/listening.js').ExpectedEvent[],
 *   readonly attempt: import('../domain/listening.js').Attempt,
 *   stop(): Promise<PracticeResult>,
 * }} PracticeSession
 */

/**
 * @param {{
 *   listen: import('./listen.js').Listen,
 *   sessions: import('../ports/storage.js').SessionLogWriter,
 *   clock: import('../ports/system.js').Clock,
 *   ids: import('../ports/system.js').IdGenerator,
 * }} deps
 */
export function createPractice({ listen, sessions, clock, ids }) {
  /**
   * Остання спроба (або її старт). Нова спроба спершу зупиняє попередню через Practice — так попередня
   * потрапляє в журнал, а не зупиняється мовчки всередині Listen (CLAUDE.md, правило 11).
   * @type {Promise<PracticeSession | null>}
   */
  let current = Promise.resolve(null);
  /**
   * Усі розпочаті зупинки (із записом у журнал). Progress чекає їх перед читанням: інакше перехід
   * у «Журнал» посеред гри (зупинка йде з disconnectedCallback) прочитав би журнал до запису спроби.
   * @type {Promise<unknown>}
   */
  let pending = Promise.resolve();

  return {
    /** Виконується, коли всі вже розпочаті зупинки дописали спроби в журнал (або не змогли). */
    settled: () => pending,

    /**
     * Слухає фрагмент пісні; `stop()` повертає підсумок і записує спробу в журнал.
     * Повторні й одночасні `stop()` повертають той самий результат: подія записується рівно раз.
     * @param {string} songId
     * @param {import('../domain/tab-schema.js').Tab} tab
     * @param {{ fromBar?: number, toBar?: number }} range
     * @param {(progress: import('./listen.js').ListenProgress) => void} onProgress
     * @returns {Promise<PracticeSession>}
     */
    listen(songId, tab, range, onProgress) {
      const next = current.then(async (previous) => {
        // Збій журналу попередньої спроби вже отримав той, хто її зупиняв; новій спробі він не заважає.
        await previous?.stop().catch(() => {});
        const session = await listen.start(tab, range, onProgress);
        const startedAt = clock.now();
        const bars = fragmentBars(tab, range);
        /** @type {Promise<PracticeResult> | null} */
        let stopping = null;

        /** @returns {Promise<PracticeResult>} */
        async function finish() {
          // Мікрофон не вимкнувся як слід — спроба однаково йде в журнал (зіграні ноти не губляться),
          // а помилку мікрофона отримує той, хто зупиняв, уже після запису.
          let micError = null;
          let summary;
          try {
            summary = await session.stop();
          } catch (error) {
            micError = error;
            summary = summarize(session.expected, session.attempt);
          }
          const event = attemptEvent({ id: ids.newId(), songId, startedAt, at: clock.now(), bars, summary });
          /** @type {PracticeResult} */
          let result = { summary, journal: 'empty', event: null };
          if (event) {
            try {
              await sessions.append(event);
              result = { summary, journal: 'saved', event };
            } catch (error) {
              result = { summary, journal: 'failed', event, error };
            }
          }
          if (micError) throw micError;
          return result;
        }

        /** Одна зупинка на спробу; кожна нова потрапляє в `pending`. */
        function stop() {
          if (!stopping) {
            stopping = finish();
            pending = Promise.all([pending, stopping.catch(() => {})]);
          }
          return stopping;
        }

        /** @type {PracticeSession} */
        const practice = {
          expected: session.expected,
          get attempt() {
            return session.attempt;
          },
          stop,
        };
        return practice;
      });
      // Невдалий старт (немає мікрофона) не блокує наступних.
      current = next.catch(() => null);
      return next;
    },
  };
}

/** @typedef {ReturnType<typeof createPractice>} Practice */
