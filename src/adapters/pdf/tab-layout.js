// Розкладка сторінок PDF у таб (M2, ADR-0014): геометрія → таб-стани → такти → події → прийоми.
// Чисті функції без pdfjs: на вхід — текст і прямокутники векторних підшляхів у координатах сторінки
// (y росте вгору), тож тестуються в Node на синтетичній геометрії. Читає PDF модуль pdf-geometry.js.
// Числа й правила перевірено прототипом на 14 PDF (docs/research/pdf-parser.md, tools/proto/).
import { SCHEMA_VERSION } from '../../domain/tab-schema.js';
import { TUNINGS } from '../../domain/tuner.js';

/** @typedef {{ str: string, x: number, y: number, w: number, h: number }} TextItem */
/** @typedef {{ x0: number, x1: number, y0: number, y1: number }} Box */
/**
 * `formXObjects` — скільки form XObject на сторінці. Їхні матриці pdf-geometry.js не застосовує
 * (у жодному з 14 PDF їх немає), тож розкладка такої сторінки може бути хибною → попередження.
 * @typedef {{ text: TextItem[], boxes: Box[], formXObjects?: number }} PageGeometry
 */
/** @typedef {import('../../domain/tab-schema.js').Note} Note */
/** @typedef {import('../../domain/tab-schema.js').Technique} Technique */
/** @typedef {import('../../ports/tab-source.js').ParseResult} ParseResult */
/** @typedef {import('../../ports/tab-source.js').ParseWarning} ParseWarning */

/**
 * @typedef {{ rows: number[], spacing: number, x0: number, x1: number }} Staff
 * `rows[0]` — 1-ша струна (найвища лінія), `rows[5]` — 6-та.
 */
/**
 * Нота на папері до групування в події. `cx` — центр цифри по x, `item` — текст, з якого її взято.
 * @typedef {{ note: Note, cx: number, item: TextItem }} PlacedNote
 */

/** Допуски в pt (а де сказано — у кроках стану). Підібрано прототипом, див. research/pdf-parser.md. */
export const LAYOUT = Object.freeze({
  /** Горизонтальний відрізок стану: висота менша за це. */
  lineMaxHeight: 1.5,
  /** Відрізки однієї лінії стану мають y у цих межах. */
  levelTolerance: 0.3,
  /** Лінія стану: сумарна довжина відрізків рівня (лінії розірвані навколо цифр). */
  levelMinLength: 60,
  /** Крок таб-стану. Нотний стан має ~4,25 pt і відсікається нижньою межею. */
  spacingMin: 4.5,
  spacingMax: 12,
  /** Відхилення кроку між лініями одного стану. */
  spacingTolerance: 0.4,
  /** Лінії одного стану починаються й закінчуються в цих межах по x. */
  staffEdgeTolerance: 15,
  /** Риска: ширина менша за це… */
  barlineMaxWidth: 4,
  /** …і обидва кінці на крайніх лініях стану з цим допуском (штилі довші, ADR-0014). */
  barlineEdgeTolerance: 0.8,
  /** Риски ближче за це — одна межа (подвійна риска, знак репризи). */
  barlineMerge: 5,
  /** Такт вужчий за це — не такт (проміжок між подвійною рискою і краєм стану). */
  barMinWidth: 8,
  /** Центр цифри (`y + 0,35·h`) від лінії струни, у кроках стану. */
  rowTolerance: 0.3,
  noteCenterRatio: 0.35,
  /** Ноти з центрами ближче за це по x — одна подія. */
  eventTolerance: 3,
  /** `<n>` праворуч від цифри на тій самій струні ближче за це (pt) — лад торкання штучного флажолета.
   * Траплялося 0,8–3,8 pt («Мовчати», «Добрий вечір», «Adam»). */
  harmonicAttach: 5,
  /** …і лише якщо `<n>` надруковано дрібніше за цифру (5 pt проти 7 pt в усіх 14 PDF).
   * Натуральний флажолет має шрифт цифри і може стояти так само близько («Дідько», `<5>` за 3,7 pt). */
  harmonicFontRatio: 0.85,
  /** Таб-стан вирівняний за лівим або правим полем систем з нотами (сітки акордів — ні). */
  marginTolerance: 3,
  /** Позначки прийомів (H, P, sl., ½) — над станом, на такій висоті в кроках стану. */
  markMinAbove: 0,
  markMaxAbove: 3.5,
  /** Номер такту: x у [риска − 5; риска + 1] для внутрішніх рисок. */
  numberBefore: 5,
  numberAfter: 1,
});

// ---------- Таблиці (правило 5 CLAUDE.md: дані замість ланцюжків if)

/**
 * Токени нот на рядку струни: регулярний вираз → нота. Порядок важливий лише для читача.
 * `(n)`, `(X)` і `(<n>)` — нота в дужках (ADR-0015). `<n>` окремо — натуральний флажолет на ладу n;
 * `<n>` впритул до цифри — лад торкання штучного флажолета (обробляє attachHarmonicFrets).
 * @type {{ re: RegExp, note: (m: RegExpMatchArray) => Omit<Note, 'string'> }[]}
 */
const NOTE_TOKENS = [
  { re: /^(\d{1,2})$/, note: (m) => ({ fret: Number(m[1]), techniques: [] }) },
  { re: /^[xX]$/, note: () => ({ techniques: ['mute'] }) },
  { re: /^\((\d{1,2})\)$/, note: (m) => ({ fret: Number(m[1]), techniques: ['parenthesized'] }) },
  { re: /^\([xX]\)$/, note: () => ({ techniques: ['mute', 'parenthesized'] }) },
  { re: /^<(\d{1,2})>$/, note: (m) => ({ fret: Number(m[1]), techniques: ['harmonic'] }) },
  { re: /^\(<(\d{1,2})>\)$/, note: (m) => ({ fret: Number(m[1]), techniques: ['harmonic', 'parenthesized'] }) },
];

/**
 * Позначки над станом: текст → прийом і до якої ноти він належить.
 * - `next`: нота праворуч від позначки (H, P, sl. стоять між двома нотами; прийом — у ноти, куди приходять);
 * - `prev`: нота ліворуч (½, full — висота підтяжки над стрілкою від ноти).
 * AH не тут: штучний флажолет визначається за `<n>` біля цифри, бо AH над станом не каже, яка струна.
 * @type {Record<string, { technique: Technique, attach: 'next' | 'prev' }>}
 */
const MARKS = {
  H: { technique: 'hammer', attach: 'next' },
  P: { technique: 'pull', attach: 'next' },
  'sl.': { technique: 'slide', attach: 'next' },
  '½': { technique: 'bend', attach: 'prev' },
  full: { technique: 'bend', attach: 'prev' },
};

/**
 * Стрій за текстом у шапці (малими літерами) → id строю тюнера: ноти беремо з домену (ADR-0022), одна таблиця
 * на два місця. Невідомий текст → стандартний стрій і попередження.
 * @type {Readonly<Record<string, import('../../domain/tuner.js').TuningId>>}
 */
const TUNING_BY_HEADER = Object.freeze({
  'standard tuning': 'standard',
  'tune down 1/2 step': 'half-step-down',
  'drop d': 'drop-d',
  'drop d tuning': 'drop-d',
});

/** Ноти строю — власна копія для кожного табу (доменна таблиця заморожена). @param {import('../../domain/tuner.js').TuningId} id */
const tuningNotes = (id) => [...TUNINGS[id]];

/** @param {string} text */
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Текст шапки → що з ним робити. Правила застосовуються до тексту першої сторінки згори вниз,
 * і кожне поле бере **перше** значення, тобто найвище на сторінці: темп із шапки, а не зміна темпу в такті 5.
 * @type {{ re: RegExp, apply: (m: RegExpMatchArray, out: HeaderInfo) => void }[]}
 */
const HEADER_RULES = [
  { re: /^=\s*(\d{2,3})$/, apply: (m, out) => { out.tempo ??= Number(m[1]); } },
  {
    re: new RegExp(`^(${Object.keys(TUNING_BY_HEADER).map(escapeRegExp).join('|')})$`, 'i'),
    apply: (m, out) => { out.tuning ??= tuningNotes(TUNING_BY_HEADER[m[1].toLowerCase()]); },
  },
  { re: /\btun(e|ing)\b/i, apply: (m, out) => { out.unknownTuning ??= m.input ?? ''; } },
  { re: /^Capo\.? fret (\d{1,2})$/i, apply: (m, out) => { out.capo ??= Number(m[1]); } },
];

/** @typedef {{ tempo?: number, tuning?: string[], unknownTuning?: string, capo?: number }} HeaderInfo */

// ---------- Допоміжні

const near = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ tol) => Math.abs(a - b) <= tol;

/**
 * Групує відсортовані значення: сусідні ближче за `tol` — одна група.
 * @template T
 * @param {T[]} items
 * @param {(item: T) => number} value
 * @param {number} tol
 * @returns {{ value: number, items: T[] }[]}
 */
export function cluster(items, value, tol) {
  const sorted = [...items].sort((a, b) => value(a) - value(b));
  /** @type {{ items: T[], last: number }[]} */
  const groups = [];
  for (const item of sorted) {
    const v = value(item);
    const g = groups.at(-1);
    if (g && v - g.last <= tol) {
      g.items.push(item);
      g.last = v;
    } else groups.push({ items: [item], last: v });
  }
  return groups.map((g) => ({ value: g.items.reduce((s, i) => s + value(i), 0) / g.items.length, items: g.items }));
}

// ---------- Кроки

/**
 * Таб-стани сторінки: 6 горизонтальних рівнів з однаковим кроком (ADR-0014, п. 4).
 * Сітки акордів теж проходять цю перевірку; їх відкидає `selectTabStaves`.
 * @param {Box[]} boxes
 * @returns {Staff[]}
 */
export function findStaves(boxes) {
  const L = LAYOUT;
  const horizontal = boxes.filter((b) => b.y1 - b.y0 < L.lineMaxHeight && b.x1 - b.x0 > 3);
  const levels = cluster(horizontal, (b) => (b.y0 + b.y1) / 2, L.levelTolerance)
    .map((g) => ({
      y: g.value,
      length: g.items.reduce((s, b) => s + b.x1 - b.x0, 0),
      x0: Math.min(...g.items.map((b) => b.x0)),
      x1: Math.max(...g.items.map((b) => b.x1)),
    }))
    .filter((l) => l.length > L.levelMinLength)
    .sort((a, b) => b.y - a.y);

  /** @type {Staff[]} */
  const staves = [];
  for (let i = 0; i + 5 < levels.length; i++) {
    const run = levels.slice(i, i + 6);
    const spacing = run[0].y - run[1].y;
    if (spacing < L.spacingMin || spacing > L.spacingMax) continue;
    const even = run.every((l, k) => k === 0 || near(run[k - 1].y - l.y, spacing, L.spacingTolerance));
    const aligned = run.every((l) => near(l.x0, run[0].x0, L.staffEdgeTolerance) && near(l.x1, run[0].x1, L.staffEdgeTolerance));
    if (!even || !aligned) continue;
    staves.push({
      rows: run.map((l) => l.y),
      spacing: (run[0].y - run[5].y) / 5,
      x0: Math.min(...run.map((l) => l.x0)),
      x1: Math.max(...run.map((l) => l.x1)),
    });
    i += 5;
  }
  return staves;
}

/**
 * x меж тактів стану: риски, що збігаються за висотою зі станом, плюс краї стану (ADR-0014, п. 1).
 * @param {Staff} staff
 * @param {Box[]} boxes
 * @returns {number[]}
 */
export function findBarlines(staff, boxes) {
  const L = LAYOUT;
  const top = staff.rows[0];
  const bottom = staff.rows[5];
  const lines = boxes.filter((b) => b.x1 - b.x0 < L.barlineMaxWidth
    && near(b.y1, top, L.barlineEdgeTolerance) && near(b.y0, bottom, L.barlineEdgeTolerance)
    && b.x0 >= staff.x0 - 3 && b.x1 <= staff.x1 + 3);
  const xs = cluster(lines, (b) => (b.x0 + b.x1) / 2, L.barlineMerge).map((g) => g.value);
  if (!xs.length || xs[0] - staff.x0 > L.barlineMerge) xs.unshift(staff.x0);
  if (staff.x1 - /** @type {number} */ (xs.at(-1)) > L.barlineMerge) xs.push(staff.x1);
  return xs;
}

/**
 * Ноти стану: токени з NOTE_TOKENS, центр яких лежить на лінії струни.
 * @param {Staff} staff
 * @param {TextItem[]} text
 * @returns {PlacedNote[]}
 */
export function findNotes(staff, text) {
  const L = LAYOUT;
  /** @type {PlacedNote[]} */
  const notes = [];
  for (const item of text) {
    if (item.x < staff.x0 - 2 || item.x > staff.x1 + 2) continue;
    const token = NOTE_TOKENS.map((t) => ({ t, m: item.str.match(t.re) })).find((r) => r.m);
    if (!token?.m) continue;
    const cy = item.y + item.h * L.noteCenterRatio;
    const row = staff.rows.findIndex((r) => near(r, cy, staff.spacing * L.rowTolerance));
    if (row < 0) continue;
    notes.push({ note: { string: row + 1, ...token.t.note(token.m) }, cx: item.x + item.w / 2, item });
  }
  return attachHarmonicFrets(notes);
}

/**
 * `<n>` впритул праворуч від цифри на тій самій струні **і дрібнішим шрифтом** — це не окрема нота,
 * а лад торкання штучного флажолета (`harmonicFret`, як «0 <24>» у вступі «Мовчати»).
 * `<n>` шрифтом цифри — натуральний флажолет, навіть поруч з іншою нотою.
 * @param {PlacedNote[]} notes
 * @returns {PlacedNote[]}
 */
function attachHarmonicFrets(notes) {
  const absorbed = new Set();
  for (const h of notes) {
    if (!/^<\d+>$/.test(h.item.str)) continue;
    const host = notes.find((n) => n !== h && n.note.string === h.note.string && /^\d+$/.test(n.item.str)
      && near(n.item.x + n.item.w, h.item.x, LAYOUT.harmonicAttach)
      && h.item.h < n.item.h * LAYOUT.harmonicFontRatio);
    if (!host) continue;
    host.note.harmonicFret = h.note.fret;
    host.note.techniques.push('artificial-harmonic');
    absorbed.add(h);
  }
  return notes.filter((n) => !absorbed.has(n));
}

/**
 * Прийоми з позначок над станом (таблиця MARKS) додаються до нот.
 * `next` (H, P, sl.): Guitar Pro ставить позначку над серединою дуги між двома нотами однієї струни.
 * Тому з пар «нота → наступна нота на тій самій струні» береться та, чия середина найближча
 * до центру позначки, а прийом іде в другу ноту пари. Найближча нота праворуч — лише запасний варіант,
 * бо поруч з акордом вона часто на іншій струні.
 * `prev` (½, full): найближча нота ліворуч.
 * @param {Staff} staff
 * @param {TextItem[]} text
 * @param {PlacedNote[]} notes
 */
export function applyMarks(staff, text, notes) {
  const L = LAYOUT;
  const byX = [...notes].sort((a, b) => a.cx - b.cx);
  /** Пари сусідніх нот на одній струні: [звідки, куди]. */
  const pairs = byX.flatMap((from, i) => {
    const to = byX.slice(i + 1).find((n) => n.note.string === from.note.string);
    return to ? [[from, to]] : [];
  });
  for (const item of text) {
    const mark = MARKS[item.str];
    if (!mark || item.x < staff.x0 || item.x > staff.x1) continue;
    const above = (item.y - staff.rows[0]) / staff.spacing;
    if (above <= L.markMinAbove || above > L.markMaxAbove) continue;
    const center = item.x + item.w / 2;
    const target = mark.attach === 'next'
      ? pairs.filter(([from, to]) => from.cx < center && to.cx > center)
        .sort((a, b) => Math.abs((a[0].cx + a[1].cx) / 2 - center) - Math.abs((b[0].cx + b[1].cx) / 2 - center))[0]?.[1]
        ?? byX.find((n) => n.cx > center)
      : byX.filter((n) => n.cx < center).at(-1);
    if (target && !target.note.techniques.includes(mark.technique)) target.note.techniques.push(mark.technique);
  }
}

/**
 * Номери тактів над станом (лише для перевірки, ADR-0014, п. 3): цифри, що не є нотами,
 * між цим станом і попереднім, з того y-рядка, чиї цифри стоять біля внутрішніх рисок
 * (тріолі «3» стоять над нотами, а не біля рисок).
 * @param {Staff} staff
 * @param {number} ceiling y нижньої лінії попереднього стану (або Infinity)
 * @param {number[]} barlines
 * @param {TextItem[]} text
 * @param {Set<TextItem>} noteItems
 * @returns {{ n: number, x: number }[]}
 */
export function findBarNumbers(staff, ceiling, barlines, text, noteItems) {
  const L = LAYOUT;
  const candidates = text.filter((t) => /^\d{1,3}$/.test(t.str) && !noteItems.has(t)
    && t.y > staff.rows[0] + staff.spacing && t.y < ceiling && t.x >= staff.x0 - 6 && t.x <= staff.x1);
  const inner = barlines.slice(1, -1);
  const nearBarline = (/** @type {TextItem} */ t) => inner.some((x) => t.x >= x - L.numberBefore && t.x <= x + L.numberAfter);
  const rows = cluster(candidates, (t) => t.y, 0.5)
    .map((r) => ({ items: r.items, score: r.items.filter(nearBarline).length, y: r.value }))
    .sort((a, b) => b.score - a.score || a.y - b.y);
  return rows.length ? rows[0].items.map((t) => ({ n: Number(t.str), x: t.x })) : [];
}

/**
 * Шапка: темп, стрій, капо (таблиця HEADER_RULES). Береться перше збігле значення.
 * Капо йде в `Tab.capo`: лади в табі рахуються від нього (src/domain/tab-schema.js).
 * @param {TextItem[]} text
 * @returns {HeaderInfo}
 */
export function readHeader(text) {
  /** @type {HeaderInfo} */
  const out = {};
  for (const item of [...text].sort((a, b) => b.y - a.y)) {
    const rule = HEADER_RULES.map((r) => ({ r, m: item.str.match(r.re) })).find((x) => x.m);
    if (rule?.m) rule.r.apply(rule.m, out);
  }
  return out;
}

/**
 * Кандидати в таб-стани сторінки з рисками й нотами (ще без відбору).
 * @param {PageGeometry} page
 */
function candidateStaves(page) {
  return findStaves(page.boxes)
    .map((staff) => ({ staff, barlines: findBarlines(staff, page.boxes), notes: findNotes(staff, page.text) }));
}

/** @typedef {ReturnType<typeof candidateStaves>[number]} CandidateStaff */

/**
 * Найчастіше значення, округлене до pt, або null для порожнього списку.
 * @param {number[]} values
 * @returns {number | null}
 */
function mode(values) {
  /** @type {Map<number, number>} */
  const counts = new Map();
  for (const v of values) counts.set(Math.round(v), (counts.get(Math.round(v)) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/**
 * Відбір таб-станів серед кандидатів (6 рівних ліній) у всьому документі.
 * Сітки акордів теж мають 6 рівних ліній, але стоять окремо від систем: таб-стан вирівняний
 * за лівим **або** правим полем систем, на яких є ноти (останній рядок буває коротшим, перший —
 * з відступом). Напису «TAB» текстом у PDF немає (це гліф), тож ознака — поля, а не напис.
 * Стан лише з паузами вирівняний так само, тож не губиться, і нумерація тактів не зсувається.
 * @param {CandidateStaff[][]} pages
 * @returns {CandidateStaff[][]}
 */
export function selectTabStaves(pages) {
  const withNotes = pages.flat().filter((s) => s.notes.length > 0);
  const left = mode(withNotes.map((s) => s.staff.x0));
  const right = mode(withNotes.map((s) => s.staff.x1));
  if (left === null || right === null) return pages.map(() => []);
  const tol = LAYOUT.marginTolerance;
  return pages.map((staves) => staves.filter((s) => near(s.staff.x0, left, tol) || near(s.staff.x1, right, tol)));
}

/**
 * Відібрані стани однієї сторінки → такти (ще без наскрізної нумерації).
 * @param {PageGeometry} page
 * @param {CandidateStaff[]} staves
 */
export function layoutPage(page, staves) {
  const noteItems = new Set(staves.flatMap((s) => s.notes.map((n) => n.item)));
  return staves.map((s, i) => {
    applyMarks(s.staff, page.text, s.notes);
    const ceiling = i > 0 ? staves[i - 1].staff.rows[5] : Infinity;
    const numbers = findBarNumbers(s.staff, ceiling, s.barlines, page.text, noteItems);
    /** @type {{ x0: number, x1: number, printed: number | null, events: Note[][] }[]} */
    const bars = [];
    for (let k = 0; k + 1 < s.barlines.length; k++) {
      const [x0, x1] = [s.barlines[k], s.barlines[k + 1]];
      if (x1 - x0 < LAYOUT.barMinWidth) continue;
      const inBar = s.notes.filter((n) => n.cx > x0 && n.cx < x1);
      const events = cluster(inBar, (n) => n.cx, LAYOUT.eventTolerance)
        .map((g) => g.items.map((n) => n.note).sort((a, b) => a.string - b.string));
      const label = numbers.filter((m) => m.x >= x0 - 6 && m.x < x1 - 6).sort((a, b) => a.x - b.x)[0];
      bars.push({ x0, x1, printed: label ? label.n : null, events });
    }
    return bars;
  });
}

/**
 * Усі сторінки → результат порту TabSource.
 * `Bar.index` — наскрізний лічильник у порядку на папері (ADR-0014, п. 2); надрукований номер,
 * що не збігся з ним, дає попередження. Репризи не розгортаються (plan.md, «Знахідки», M9).
 * @param {PageGeometry[]} pages
 * @returns {ParseResult}
 */
export function layoutTab(pages) {
  const selected = selectTabStaves(pages.map(candidateStaves));
  const bars = pages.flatMap((page, p) => layoutPage(page, selected[p]).flat());
  if (!bars.length) return { kind: 'not-a-tab', message: 'У файлі немає жодного таб-стану з цифрами ладів.' };

  /** @type {ParseWarning[]} */
  const warnings = [];
  const forms = pages.reduce((sum, page) => sum + (page.formXObjects ?? 0), 0);
  if (forms > 0) {
    warnings.push({
      code: 'pdf-form-xobject',
      message: `У PDF є form XObject (${forms}): їхню графіку розкладка не враховує, перевірте такти вручну.`,
    });
  }
  const header = readHeader(pages[0].text);
  if (!header.tuning) {
    warnings.push({
      code: 'tuning-unknown',
      message: header.unknownTuning
        ? `Стрій «${header.unknownTuning}» не розпізнано, прийнято стандартний.`
        : 'Стрій не вказано, прийнято стандартний.',
    });
  }

  const tabBars = bars.map((bar, i) => {
    const index = i + 1;
    if (bar.printed !== null && bar.printed !== index) {
      warnings.push({ code: 'bar-number-mismatch', bar: index, message: `Такт ${index} за рисками, а надруковано номер ${bar.printed}.` });
    }
    return { index, events: bar.events.map((notes, k) => ({ index: k, notes })) };
  });

  /** @type {import('../../ports/tab-source.js').ParsedTab} */
  const tab = { schemaVersion: SCHEMA_VERSION, tuning: header.tuning ?? tuningNotes('standard'), bars: tabBars };
  if (header.tempo) tab.tempo = header.tempo;
  if (header.capo) tab.capo = header.capo;
  return { kind: 'tab', tab, warnings };
}
