// Повідомлення на помилки мікрофона за `DOMException.name` (порти PitchStream і Recorder).
// Поки ним користується лише запис (M12); song-view і tuner-view мають власні копії — «Знахідки» в plan.md.

const MIC_ERRORS = Object.freeze({
  NotAllowedError: 'Немає доступу до мікрофона. Дозвольте його в налаштуваннях сайту браузера і спробуйте ще раз.',
  NotFoundError: 'Мікрофон не знайдено. Під\'єднайте його і спробуйте ще раз.',
  NotReadableError: 'Мікрофон зайнятий іншою програмою.',
});

/** @param {unknown} error @param {string} fallback текст на будь-яку іншу помилку */
export function micErrorText(error, fallback) {
  const name = /** @type {{ name?: unknown } | null} */ (error)?.name;
  return typeof name === 'string' && Object.hasOwn(MIC_ERRORS, name) ? MIC_ERRORS[/** @type {keyof typeof MIC_ERRORS} */ (name)] : fallback;
}
