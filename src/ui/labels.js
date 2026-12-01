// Підписи для UI. Порядок ключів — порядок у списках вибору (той самий, що SONG_STATUSES у app).

/** @type {Readonly<Record<import('../domain/records.js').Song['status'], string>>} */
export const STATUS_LABELS = Object.freeze({ imported: 'завантажено', learning: 'вчу зараз', learned: 'вивчено' });

/**
 * Строї тюнера (ADR-0022). Ноти — як їх зазвичай пишуть гітаристи: від 6-ї струни до 1-ї
 * (у моделі порядок протилежний, ADR-0016).
 * @type {Readonly<Record<import('../domain/tuner.js').TuningId, string>>}
 */
export const TUNING_LABELS = Object.freeze({
  standard: 'Стандартний',
  'half-step-down': 'На півтону нижче (Eb)',
  'drop-d': 'Drop D',
});
