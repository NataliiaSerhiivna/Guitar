// Порти метронома (M9, ADR-0007, ADR-0027). Лише контракти (JSDoc-типи).
// Реалізація — src/adapters/audio/web-audio-metronome.js (AudioContext і setInterval браузера).
// Шар app не звертається до AudioContext чи setInterval напряму (ESLint no-undef), тож отримує їх тут.

/**
 * Годинник і динамік метронома:
 * - `currentTime` — секунди годинника аудіо (як `AudioContext.currentTime`): за ним плануються кліки;
 * - `click(time, accent)` — запланувати клік на момент `time` цього годинника (сильна доля — `accent`);
 * - `resume` — дозволити звук (браузер вимагає жесту користувачки для першого запуску);
 * - `silence` — прибрати вже заплановані, але ще не зіграні кліки (вимкнення метронома).
 * @typedef {{
 *   currentTime(): number,
 *   click(time: number, accent: boolean): void,
 *   resume(): Promise<void>,
 *   silence(): void,
 * }} AudioClock
 */

/**
 * Будильник: викликає `fn` приблизно кожні `ms` мілісекунд, повертає функцію скасування.
 * Неточний (пробудження запізнюються, у фоновій вкладці — сильно), тож лише будить планувальник:
 * час кліків береться з AudioClock (ADR-0007).
 * @typedef {{ every(ms: number, fn: () => void): () => void }} Waker
 */

export {};
