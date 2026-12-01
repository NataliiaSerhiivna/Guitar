// Розкладка такту для <tab-view> (ADR-0023): такт → позиції подій і нот у одиницях viewBox, підписи.
// Чиста функція без DOM, тестується в Node (test/ui/tab-view-layout.test.js).
// Ритму немає (ADR-0006), тож події стоять одна за одною; ширина колонки — від найдовшого підпису в ній.
// Файл названо не tab-layout.js, бо так зветься розкладка PDF у парсері (src/adapters/pdf/tab-layout.js).

/** @typedef {import('../domain/tab-schema.js').Bar} Bar */
/** @typedef {import('../domain/tab-schema.js').Note} Note */
/** @typedef {import('../domain/tab-schema.js').Technique} Technique */

/**
 * Геометрія в одиницях viewBox. Розмір на екрані задає токен `--tab-bar-height` (ADR-0020),
 * тож тут лише пропорції: це не CSS-розміри.
 */
export const GEOMETRY = Object.freeze({
  /** Відстань між струнами. */
  stringGap: 10,
  /** Рядок над станом: номер такту й позначки прийомів. */
  marksRow: 17,
  /** Базова лінія позначки прийому: вище за верх цифри на 1-й струні разом з її обвідкою. */
  markBaseline: 8.5,
  /** Розмір шрифту позначок і номера такту. */
  markFontSize: 5.25,
  /** Поле під 6-ю струною. */
  bottom: 6,
  /** Поля ліворуч і праворуч від крайніх подій. */
  padding: 6,
  /** Ширина одного символу підпису (моноширинний шрифт розміру `fontSize`). */
  charWidth: 4.4,
  fontSize: 7.5,
  /** Найвужча колонка події (одна цифра). */
  minColumn: 12,
  /** Зазор між підписами сусідніх подій. */
  columnGap: 5,
  /** Порожній такт (пауза) — не нульової ширини. */
  emptyBar: 24,
});

/**
 * Позначки прийомів над подією — ті самі, що друкує PDF (spec, «Доменні факти»).
 * Прийоми, яких тут немає, видно в самому підписі ноти (`NOTE_LABEL_RULES`).
 * @type {Readonly<Partial<Record<Technique, string>>>}
 */
export const TECHNIQUE_MARKS = Object.freeze({
  slide: 'sl.',
  hammer: 'H',
  pull: 'P',
  bend: 'B',
  'artificial-harmonic': 'AH',
});

/**
 * Як прийом змінює підпис ноти, у порядку застосування (правило 5 CLAUDE.md):
 * натуральний флажолет `<12>`, штучний `0<24>`, дужки — останні, навколо всього: `(<12>)`.
 * @type {ReadonlyArray<{ technique: Technique, apply: (label: string, note: Note) => string }>}
 */
const NOTE_LABEL_RULES = Object.freeze([
  { technique: 'harmonic', apply: (label) => `<${label}>` },
  { technique: 'artificial-harmonic', apply: (label, note) => (note.harmonicFret === undefined ? label : `${label}<${note.harmonicFret}>`) },
  { technique: 'parenthesized', apply: (label) => `(${label})` },
]);

/**
 * Підпис ноти на струні: лад, X для заглушеної, з позначками флажолетів і дужками.
 * @param {Note} note
 */
export function noteLabel(note) {
  const base = note.techniques.includes('mute') || note.fret === undefined ? 'X' : String(note.fret);
  return NOTE_LABEL_RULES.reduce((label, rule) => (note.techniques.includes(rule.technique) ? rule.apply(label, note) : label), base);
}

/**
 * Позначки прийомів події без повторів, у порядку `TECHNIQUE_MARKS`.
 * @param {Note[]} notes
 */
function eventMarks(notes) {
  const used = new Set(notes.flatMap((n) => n.techniques));
  return /** @type {Technique[]} */ (Object.keys(TECHNIQUE_MARKS)).filter((t) => used.has(t)).map((t) => /** @type {string} */ (TECHNIQUE_MARKS[t]));
}

/**
 * y лінії струни (1 — найтонша, угорі, як у табі).
 * @param {number} string
 */
export const stringY = (string) => GEOMETRY.marksRow + (string - 1) * GEOMETRY.stringGap;

/**
 * @typedef {{ string: number, y: number, label: string }} PlacedNote
 * @typedef {{ index: number, x: number, marks: string[], notes: PlacedNote[] }} PlacedEvent
 * @typedef {{ index: number, width: number, height: number, strings: number[], events: PlacedEvent[] }} BarLayout
 */

/**
 * Розкладка одного такту. `x` події — центр її колонки.
 * @param {Bar} bar
 * @param {number} [stringCount] кількість струн (довжина `tuning`)
 * @returns {BarLayout}
 */
export function layoutBar(bar, stringCount = 6) {
  const g = GEOMETRY;
  const strings = Array.from({ length: stringCount }, (_, i) => stringY(i + 1));
  const height = stringY(stringCount) + g.bottom;
  let x = g.padding;
  const events = bar.events.map((event) => {
    const notes = event.notes.map((note) => ({ string: note.string, y: stringY(note.string), label: noteLabel(note) }));
    const marks = eventMarks(event.notes);
    const longest = Math.max(1, ...notes.map((n) => n.label.length), ...marks.map((m) => m.length));
    const column = Math.max(g.minColumn, longest * g.charWidth + g.columnGap);
    const placed = { index: event.index, x: x + column / 2, marks, notes };
    x += column;
    return placed;
  });
  const width = events.length ? x + g.padding : g.emptyBar;
  return { index: bar.index, width, height, strings, events };
}

/**
 * Текстовий опис такту для скрінрідера (кнопка такту має коротку назву «Такт N», а лади — в описі):
 * події через кому, одночасні ноти через «+», біля ноти — струна. Порожній такт — «пауза».
 * @param {BarLayout} layout
 */
export function barDescription(layout) {
  if (!layout.events.length) return 'пауза';
  return layout.events
    .map((e) => [...e.marks, e.notes.map((n) => `${n.label} на ${n.string}-й`).join(' + ')].join(' '))
    .join(', ');
}

/**
 * Виділення діапазону тактів: клік — один такт, клік із Shift — від опорного такту до цього (у будь-який бік).
 * Опорний такт — перший клік без Shift; без опори Shift-клік поводиться як звичайний.
 * @typedef {{ anchor: number, from: number, to: number }} BarSelection
 * @param {BarSelection | null} current
 * @param {number} bar номер такту (`Bar.index`)
 * @param {boolean} extend
 * @returns {BarSelection}
 */
export function selectBars(current, bar, extend) {
  if (!extend || !current) return { anchor: bar, from: bar, to: bar };
  return { anchor: current.anchor, from: Math.min(current.anchor, bar), to: Math.max(current.anchor, bar) };
}
