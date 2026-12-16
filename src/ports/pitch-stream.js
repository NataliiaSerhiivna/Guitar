// Порт PitchStream (ADR-0005, ADR-0021): потік розпізнаних висот із мікрофона. Лише контракти (JSDoc-типи).
// Реалізація — src/adapters/audio/web-audio-pitch-stream.js (AudioWorklet + доменний YIN).
// Подія несе частоту, а не ноту: перевести її в MIDI можна лише з еталоном A4, а це налаштування,
// яке знає застосунок (ADR-0022), а не адаптер.

/**
 * - `hz` — основна частота, Гц;
 * - `confidence` — 0…1, 1 − d'(τ) з YIN;
 * - `rms` — рівень вікна, 0…1 (з YIN): за ним `trackOnset` і тюнер відрізняють нову атаку від згасання (ADR-0030);
 * - `t` — час звуку, мс, на годиннику аудіоконтексту (від його старту): так події з тим самим
 *   годинником, що й метроном (ADR-0007), порівнюються без зсуву.
 * Тиша й шум подій не дають.
 * @typedef {{ hz: number, confidence: number, rms: number, t: number }} PitchEvent
 */

/**
 * Відкрите прослуховування. `stop` вимикає мікрофон; повторний виклик — не помилка.
 * @typedef {{ stop(): Promise<void> }} PitchSubscription
 */

/**
 * `start` просить доступ до мікрофона і викликає `onPitch` на кожну розпізнану висоту.
 * Відмова в доступі чи відсутній мікрофон — відхилений проміс з `DOMException`
 * (`NotAllowedError`, `NotFoundError`), як у `getUserMedia`.
 * @typedef {{ start(onPitch: (event: PitchEvent) => void): Promise<PitchSubscription> }} PitchStream
 */

export {};
