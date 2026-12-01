// Сервіс Practice (M11, spec F15; ADR-0008, ADR-0026): спроба «слухаю» → подія в журнал занять.
// Єдиний записувач журналу `sessions` (таблиця «Сховища» в architecture.md, ADR-0003). Обгортає Listen
// (ADR-0025: Listen нічого не записує), як ImportTab обгортає ManageSongs: UI слухає через Practice,
// а коли записувати спробу, вирішує сервіс, а не UI. Що саме записати — доменна `attemptEvent`.
import { summarize } from '../domain/listening.js';
import { passBpmPercent, startTempoTrack, trackTempo } from '../domain/metronome.js';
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
 *   readonly pass: number,
 *   stop(): Promise<PracticeResult>,
 * }} PracticeSession
 */

/**
 * Опції спроби: `loop` — зациклити фрагмент (M9); `onPass` — результат кожного завершеного проходу
 * (подія вже в журналі або запис не вдався), до наступного проходу.
 * @typedef {{ loop?: boolean, onPass?: (result: PracticeResult, pass: number) => void }} PracticeOptions
 */

/**
 * @param {{
 *   listen: import('./listen.js').Listen,
 *   sessions: import('../ports/storage.js').SessionLogWriter,
 *   clock: import('../ports/system.js').Clock,
 *   ids: import('../ports/system.js').IdGenerator,
 *   metronome: { status(): import('../domain/metronome.js').MetronomeStatus, subscribe(fn: (s: import('../domain/metronome.js').MetronomeStatus) => void): () => void },
 * }} deps
 */
export function createPractice({ listen, sessions, clock, ids, metronome }) {
  /**
   * Остання спроба (або її старт). Нова спроба спершу зупиняє попередню через Practice — так попередня
   * потрапляє в журнал, а не зупиняється мовчки всередині Listen (CLAUDE.md, правило 11).
   * @type {Promise<PracticeSession | null>}
   */
  let current = Promise.resolve(null);
  /**
   * Усі розпочаті записи (проходи й зупинки). Progress чекає їх перед читанням: інакше перехід
   * у «Журнал» посеред гри (зупинка йде з disconnectedCallback) прочитав би журнал до запису спроби.
   * @type {Promise<unknown>}
   */
  let pending = Promise.resolve();

  return {
    /** Виконується, коли всі вже розпочаті записи проходів і зупинок дописано в журнал (або не вдалося). */
    settled: () => pending,

    /**
     * Слухає фрагмент пісні; `stop()` повертає підсумок і записує спробу в журнал.
     * Повторні й одночасні `stop()` повертають той самий результат: подія записується рівно раз.
     * При зацикленні кожен завершений прохід — окрема подія; `stop()` записує незавершений останній.
     * Темп проходу (`bpmPercent`) — з метронома: значення на кінець проходу, `null`, якщо метроном
     * був вимкнений хоч частину проходу (ADR-0027).
     * @param {string} songId
     * @param {import('../domain/tab-schema.js').Tab} tab
     * @param {{ fromBar?: number, toBar?: number }} range
     * @param {(progress: import('./listen.js').ListenProgress) => void} onProgress
     * @param {PracticeOptions} [options]
     * @returns {Promise<PracticeSession>}
     */
    listen(songId, tab, range, onProgress, { loop = false, onPass } = {}) {
      const next = current.then(async (previous) => {
        // Збій журналу попередньої спроби вже отримав той, хто її зупиняв; новій спробі він не заважає.
        await previous?.stop().catch(() => {});
        const bars = fragmentBars(tab, range);
        /** Стан поточного проходу: коли почався і який темп мав. Змінюється синхронно (події мікрофона й метронома). */
        let passStartedAt = 0;
        let tempo = startTempoTrack(metronome.status());
        const unsubscribe = metronome.subscribe((status) => {
          tempo = trackTempo(tempo, status);
        });
        /**
         * Записи цієї спроби — по черзі (правило 11): подія проходу, що завершився перед «Стоп»,
         * лягає в журнал раніше за подію зупинки.
         * @type {Promise<unknown>}
         */
        let writes = Promise.resolve();

        /**
         * Знімок проходу → подія (або нічого) → запис у журнал по черзі. Знімок робиться синхронно,
         * до будь-якого await, тож новий прохід уже не змінить ні часу, ні темпу цього.
         * @param {import('../domain/listening.js').Summary} summary
         * @returns {Promise<PracticeResult>}
         */
        function record(summary) {
          const event = attemptEvent({
            id: ids.newId(), songId, startedAt: passStartedAt, at: clock.now(), bars, summary, bpmPercent: passBpmPercent(tempo),
          });
          const written = writes.then(async () => {
            if (!event) return /** @type {PracticeResult} */ ({ summary, journal: 'empty', event: null });
            try {
              await sessions.append(event);
              return /** @type {PracticeResult} */ ({ summary, journal: 'saved', event });
            } catch (error) {
              return /** @type {PracticeResult} */ ({ summary, journal: 'failed', event, error });
            }
          });
          writes = written;
          pending = Promise.all([pending, written]);
          return written;
        }

        /** Новий прохід: час і темп з цього моменту. */
        const beginPass = () => {
          passStartedAt = clock.now();
          tempo = startTempoTrack(metronome.status());
        };

        let session;
        try {
          session = await listen.start(tab, range, onProgress, {
            loop,
            onPass(summary, pass) {
              const written = record(summary);
              beginPass();
              // Збій у колбеку UI не має ставати необробленою відмовою промісу (`/code-review` M9).
              if (onPass) written.then((result) => onPass(result, pass)).catch(() => {});
            },
          });
        } catch (error) {
          unsubscribe();
          throw error;
        }
        beginPass();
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
          unsubscribe();
          const result = await record(summary);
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
          get pass() {
            return session.pass;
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
