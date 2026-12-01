// Інваріанти табу, яких не виражає JSON Schema (ADR-0013). Чисті функції, нічого не імпортують.
// Передумова: таб уже пройшов схему (TAB_SCHEMA), тож форму тут повторно не перевіряємо.

/** @typedef {import('./tab-schema.js').Tab} Tab */
/** @typedef {import('./tab-schema.js').ValidationError} ValidationError */

/**
 * Номери тактів строго зростають. Пропуски дозволені (таб може бути уривком).
 * @param {Tab} tab
 * @returns {ValidationError[]}
 */
function barNumbersStrictlyIncrease(tab) {
  return tab.bars.flatMap((bar, i) => {
    if (i === 0) return [];
    const previous = tab.bars[i - 1].index;
    return bar.index > previous
      ? []
      : [{ path: `/bars/${i}/index`, message: `номер такту ${bar.index} має бути більшим за попередній (${previous})` }];
  });
}

/**
 * В одній події на кожній струні не більше однієї ноти. Заглушена нота (X) теж займає струну.
 * Помилка вказує на повторну ноту, а в повідомленні — індекс першої.
 * @param {Tab} tab
 * @returns {ValidationError[]}
 */
function oneNotePerStringInEvent(tab) {
  return tab.bars.flatMap((bar, b) =>
    bar.events.flatMap((event, e) => {
      /** @type {Map<number, number>} струна → індекс першої ноти на ній */
      const firstOnString = new Map();
      return event.notes.flatMap((note, n) => {
        const first = firstOnString.get(note.string);
        if (first === undefined) {
          firstOnString.set(note.string, n);
          return [];
        }
        return [{
          path: `/bars/${b}/events/${e}/notes/${n}/string`,
          message: `струна ${note.string} уже зайнята нотою ${first} цієї події`,
        }];
      });
    }),
  );
}

/** Усі інваріанти табу. Новий інваріант — ще один елемент списку. */
export const TAB_INVARIANTS = Object.freeze([barNumbersStrictlyIncrease, oneNotePerStringInEvent]);

/**
 * Перевіряє інваріанти табу, що вже пройшов схему. Повертає всі порушення разом; порожній масив — порушень немає.
 * @param {Tab} tab
 * @returns {ValidationError[]}
 */
export function checkTabInvariants(tab) {
  return TAB_INVARIANTS.flatMap((invariant) => invariant(tab));
}
