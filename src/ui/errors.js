// Тексти помилок для екрана: повідомлення винятку і таблиці «назва помилки → текст».

/** @param {unknown} error */
export const messageOf = (error) => (error instanceof Error ? error.message : String(error));

/**
 * Текст із таблиці за `error.name` (DOMException), інакше — `fallback`.
 * @template {Record<string, string>} T
 * @param {T} table @param {unknown} error @param {string} fallback
 */
export function textForErrorName(table, error, fallback) {
  const name = /** @type {{ name?: unknown } | null} */ (error)?.name;
  return typeof name === 'string' && Object.hasOwn(table, name) ? table[name] : fallback;
}

/** Повідомлення на помилки мікрофона за `DOMException.name` (порти PitchStream і Recorder). */
const MIC_ERRORS = Object.freeze({
  NotAllowedError: 'Немає доступу до мікрофона. Дозвольте його в налаштуваннях сайту браузера і спробуйте ще раз.',
  NotFoundError: 'Мікрофон не знайдено. Під\'єднайте його і спробуйте ще раз.',
  NotReadableError: 'Мікрофон зайнятий іншою програмою.',
});

/** Мікрофон не увімкнувся з іншої причини (тюнер, режим «слухаю»). */
export const MIC_START_FAILED = 'Не вдалося увімкнути мікрофон.';

/** @param {unknown} error @param {string} [fallback] текст на будь-яку іншу помилку */
export const micErrorText = (error, fallback = MIC_START_FAILED) => textForErrorName(MIC_ERRORS, error, fallback);
