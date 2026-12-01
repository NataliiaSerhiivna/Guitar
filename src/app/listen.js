// Сервіс Listen (M10, spec F6, F10, F11; ADR-0025): режим «слухаю» — мікрофон → початки нот → match → курсор
// і кольори нот → підсумок. Нічого не записує: налаштування лише читає (записувач — ManageSettings), а спробу
// в журнал занять (`sessions`) записуватиме Practice у M11, отримавши підсумок звідси.
// Уся логіка — у домені (listening.js); тут лише мікрофон, A4 з налаштувань і черговість прослуховувань.
import { createAttempt, createOnsetState, expectedSequence, LISTEN_TOLERANCES, match, nextPass, summarize, trackOnset } from '../domain/listening.js';
import { withDefaults } from '../domain/settings.js';

/** @typedef {import('../domain/listening.js').ExpectedEvent} ExpectedEvent */
/** @typedef {import('../domain/listening.js').Attempt} Attempt */
/** @typedef {import('../domain/listening.js').Summary} Summary */

/**
 * Що отримує UI на кожну зіграну ноту: вердикт, новий стан спроби і підсумок на цей момент.
 * `pass` — номер проходу (з 1); при зацикленні завершений прохід приходить з `finished: true`,
 * а наступна нота вже належить новому проходу.
 * @typedef {{ midi: number, verdict: import('../domain/listening.js').Verdict, attempt: Attempt, summary: Summary, finished: boolean, pass: number }} ListenProgress
 */

/**
 * Опції прослуховування: `loop` — після завершення фрагмента почати його знову, не вимикаючи мікрофона
 * (M9, ADR-0027); `onPass` — лише при зацикленні: підсумок кожного завершеного проходу (до початку наступного).
 * Без зациклення завершений фрагмент лишається спробою, яку повертає `stop()`.
 * @typedef {{ loop?: boolean, onPass?: (summary: Summary, pass: number) => void }} ListenOptions
 */

/**
 * @typedef {{ expected: ExpectedEvent[], attempt: Attempt, pass: number, stop(): Promise<Summary> }} ListenSession
 */

/**
 * @param {{
 *   pitchStream: import('../ports/pitch-stream.js').PitchStream,
 *   settings: import('../ports/storage.js').SettingsReader,
 * }} deps
 */
export function createListen({ pitchStream, settings }) {
  /**
   * Останнє прослуховування (або його старт). Новий `start` чекає, поки попереднє зупиниться:
   * два мікрофони одночасно не відкриваються, навіть якщо `start` викликали двічі поспіль (CLAUDE.md, правило 11).
   * @type {Promise<ListenSession | null>}
   */
  let current = Promise.resolve(null);

  return {
    /** Допуски, з якими працює `match` (для показу в UI і в research). */
    tolerances: LISTEN_TOLERANCES,

    /**
     * Очікувані події фрагмента без мікрофона: курсор і поліфонічні позначки можна показати до старту.
     * @param {import('../domain/tab-schema.js').Tab} tab
     * @param {{ fromBar?: number, toBar?: number }} [range]
     */
    prepare: (tab, range) => expectedSequence(tab, range),

    /**
     * Вмикає мікрофон і слухає фрагмент. Попереднє прослуховування (якщо є) спершу зупиняється.
     * Відмова в мікрофоні — відхилений проміс з `DOMException` (порт PitchStream).
     * @param {import('../domain/tab-schema.js').Tab} tab
     * @param {{ fromBar?: number, toBar?: number }} range
     * @param {(progress: ListenProgress) => void} onProgress
     * @param {ListenOptions} [options]
     * @returns {Promise<ListenSession>}
     */
    start(tab, range, onProgress, { loop = false, onPass } = {}) {
      const next = current.then(async (previous) => {
        await previous?.stop();
        const { a4 } = withDefaults(await settings.get());
        const expected = expectedSequence(tab, range);
        const tol = { a4, ...LISTEN_TOLERANCES };
        let onsets = createOnsetState();
        let attempt = createAttempt(expected);
        let pass = 1;
        let stopped = false;
        const subscription = await pitchStream.start((event) => {
          // Запізнілі події worklet-а після stop не змінюють спробу.
          if (stopped) return;
          const tracked = trackOnset(onsets, event, tol);
          onsets = tracked.state;
          if (!tracked.onset) return;
          const result = match(expected, attempt, tracked.onset.midi, tol);
          attempt = result.attempt;
          const summary = summarize(expected, attempt);
          onProgress({ midi: tracked.onset.midi, verdict: result.verdict, attempt, summary, finished: summary.completed, pass });
          // Зациклення: новий прохід одразу, у тому самому синхронному виклику — жодна нота між проходами
          // не потрапить у завершений, а stop() після цього бачить уже порожній новий прохід.
          if (!loop || !summary.completed || result.verdict.kind !== 'hit') return;
          onPass?.(summary, pass);
          attempt = nextPass(expected, attempt, tol);
          pass += 1;
        });
        /** @type {ListenSession} */
        const session = {
          expected,
          get pass() {
            return pass;
          },
          get attempt() {
            return attempt;
          },
          async stop() {
            if (!stopped) {
              stopped = true;
              await subscription.stop();
            }
            return summarize(expected, attempt);
          },
        };
        return session;
      });
      // Невдалий старт не блокує наступних: черга продовжується з «нічого не слухаємо».
      current = next.catch(() => null);
      return next;
    },
  };
}

/** @typedef {ReturnType<typeof createListen>} Listen */
