// Підписи для UI. Порядок ключів — порядок у списках вибору (той самий, що SONG_STATUSES у app).

/** @type {Readonly<Record<import('../domain/records.js').Song['status'], string>>} */
export const STATUS_LABELS = Object.freeze({ imported: 'завантажено', learning: 'вчу зараз', learned: 'вивчено' });
