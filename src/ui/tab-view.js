// <tab-view>: таб тактами, власним SVG (ADR-0023). Кожен такт — кнопка з окремим <svg>, такти
// переносяться в рядки через flex-wrap. Розкладку рахує чиста функція (tab-view-layout.js).
// Кожна нота адресується з моделі: data-bar / data-event / data-string — для виділення тактів тут,
// курсора (M9) і фарбування нот (M10) зміною класу, без перемальовування.
// Shadow DOM: стилі лише var(--…) з tokens.css, змінні успадковуються крізь межу дерева (ADR-0020).
// Клік по такту шле подію `bar-click` з `{ bar, extend }` (extend — Shift); що виділено, вирішує власник.
// Режим «слухаю» (M10, ADR-0025): властивість `practice` — курсор «чекає ноту» (spec F6) і стан подій
// (влучено / пропущено, spec F10) як атрибути `data-cursor`, `data-status`, `data-polyphonic` на групі події.
import { fill } from './dom.js';
import { barDescription, GEOMETRY, layoutBar } from './tab-view-layout.js';

const SVG = 'http://www.w3.org/2000/svg';

const STYLE = `
  :host { display: block; }
  .bars { display: flex; flex-wrap: wrap; row-gap: var(--space-4); }
  .bar {
    --bar-bg: var(--color-surface);
    display: block;
    padding: var(--space-1) 0;
    border: var(--border-width) solid transparent;
    border-radius: var(--radius-sm);
    background: var(--bar-bg);
    color: var(--color-text);
    font: inherit;
    cursor: pointer;
    transition: background-color var(--transition-fast), border-color var(--transition-fast);
  }
  .bar:hover { --bar-bg: var(--color-surface-raised); }
  .bar[aria-pressed='true'] { --bar-bg: var(--color-accent-soft); border-color: var(--color-accent-strong); }
  .bar:focus-visible { outline: var(--focus-ring-width) solid var(--color-focus); outline-offset: var(--focus-ring-offset); }
  svg { display: block; block-size: var(--tab-bar-height); inline-size: auto; overflow: visible; }
  .string, .barline { stroke: var(--color-text-muted); }
  .fret {
    fill: var(--color-text);
    font-family: var(--font-mono);
    text-anchor: middle;
    dominant-baseline: central;
    paint-order: stroke;
    stroke: var(--bar-bg);
    stroke-linejoin: round;
  }
  .mark, .number { fill: var(--color-text-muted); font-family: var(--font-sans); }
  .mark { text-anchor: middle; }
  .note-flag { fill: transparent; }
  .has-note .number { fill: var(--color-accent-strong); font-weight: var(--font-weight-bold); }
  .has-note .note-flag { fill: var(--color-accent-strong); }
  .cursor-mark { fill: transparent; }
  [data-cursor] .cursor-mark { fill: var(--color-accent-strong); }
  [data-cursor] .fret { fill: var(--color-accent-strong); font-weight: var(--font-weight-bold); }
  [data-status='hit'] .fret { fill: var(--color-success); }
  [data-status='skip'] .fret { fill: var(--color-danger); }
  [data-status='skip'] .cursor-mark { fill: var(--color-danger); }
  [data-status='optional-skip'] .fret { fill: var(--color-text-muted); }
`;

/** Товщина ліній і обведення цифр — в одиницях viewBox, як решта геометрії (не CSS-розміри). */
const STROKE = Object.freeze({ line: 0.4, fretHalo: 3, flag: 1.2 });
/** Позначка курсора під подією — в одиницях viewBox: ширина і висота риски під 6-ю струною. */
const CURSOR_MARK = Object.freeze({ width: 8, height: 1.5, gap: 2.5 });

/**
 * Елемент SVG з атрибутами.
 * @param {string} tag
 * @param {Record<string, string | number>} attrs
 * @param {string} [text]
 */
function svgEl(tag, attrs, text) {
  const el = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  if (text !== undefined) el.textContent = text;
  return el;
}

/**
 * SVG одного такту.
 * @param {import('./tab-view-layout.js').BarLayout} layout
 */
function barSvg(layout) {
  const { width, height, strings } = layout;
  const g = GEOMETRY;
  const svg = svgEl('svg', { viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true' });
  svg.append(
    svgEl('rect', { class: 'note-flag', x: 0, y: 0, width, height: STROKE.flag }),
    svgEl('text', { class: 'number', x: 1, y: g.markBaseline, 'font-size': g.markFontSize }, String(layout.index)),
    ...strings.map((y) => svgEl('line', { class: 'string', x1: 0, x2: width, y1: y, y2: y, 'stroke-width': STROKE.line })),
    ...[0, width].map((x) => svgEl('line', { class: 'barline', x1: x, x2: x, y1: strings[0], y2: strings.at(-1) ?? 0, 'stroke-width': STROKE.line })),
  );
  for (const event of layout.events) {
    const group = svgEl('g', { 'data-event': event.index });
    // Курсор «чекає ноту» — риска під подією (поки курсора немає, прозора).
    group.append(
      svgEl('rect', {
        class: 'cursor-mark',
        x: event.x - CURSOR_MARK.width / 2,
        y: height - g.bottom + CURSOR_MARK.gap,
        width: CURSOR_MARK.width,
        height: CURSOR_MARK.height,
      }),
    );
    event.marks.forEach((mark, i) =>
      // Кілька прийомів на одній події — стовпчиком угору.
      group.append(svgEl('text', { class: 'mark', x: event.x, y: g.markBaseline - i * g.markFontSize, 'font-size': g.markFontSize }, mark)),
    );
    for (const note of event.notes) {
      const noteGroup = svgEl('g', { 'data-string': note.string });
      noteGroup.append(svgEl('text', { class: 'fret', x: event.x, y: note.y, 'font-size': g.fontSize, 'stroke-width': STROKE.fretHalo }, note.label));
      group.append(noteGroup);
    }
    svg.append(group);
  }
  return svg;
}

/**
 * Стан режиму «слухаю» для показу: курсор (подія, яку чекають, або `null` — фрагмент пройдено) і події
 * фрагмента зі станом. Адреса події — `Bar.index` і `Event.index`, як у моделі.
 * @typedef {{
 *   cursor: { bar: number, event: number } | null,
 *   events: { bar: number, event: number, status: 'hit' | 'skip' | 'optional-skip' | null, polyphonic: boolean }[],
 * }} PracticeMarks
 */

export class TabView extends HTMLElement {
  /** @type {import('../domain/tab-schema.js').Tab | null} */
  #tab = null;
  /** @type {{ from: number, to: number } | null} */
  #selection = null;
  /** @type {ReadonlySet<number>} */
  #noteBars = new Set();
  /** @type {PracticeMarks | null} */
  #practice = null;
  /** Такт, до якого востаннє прокручено курсор: прокрутка лише при переході в інший такт. */
  #cursorBar = /** @type {number | null} */ (null);

  constructor() {
    super();
    const root = this.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = STYLE;
    const bars = document.createElement('div');
    bars.className = 'bars';
    bars.setAttribute('role', 'group');
    bars.setAttribute('aria-label', 'Такти табу');
    /** @param {Event} e @param {boolean} extend */
    const emit = (e, extend) => {
      const button = /** @type {Element} */ (e.target).closest('button[data-bar]');
      if (!button) return;
      const bar = Number(button.getAttribute('data-bar'));
      this.dispatchEvent(new CustomEvent('bar-click', { detail: { bar, extend } }));
    };
    bars.addEventListener('click', (e) => emit(e, e.shiftKey));
    // Shift+Enter / Shift+Space: клік, яким браузер активує кнопку з клавіатури, не гарантує shiftKey,
    // тож діапазон з клавіатури обробляємо тут, а клік браузера скасовуємо.
    bars.addEventListener('keydown', (e) => {
      if (!e.shiftKey || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      emit(e, true);
    });
    root.append(style, bars);
  }

  /** @param {import('../domain/tab-schema.js').Tab | null} tab */
  set tab(tab) {
    this.#tab = tab;
    this.#render();
  }

  get tab() {
    return this.#tab;
  }

  /** Виділений діапазон тактів (`Bar.index`) або `null`. @param {{ from: number, to: number } | null} selection */
  set selection(selection) {
    this.#selection = selection;
    this.#mark();
  }

  /** Номери тактів, до яких є нотатки. @param {ReadonlySet<number>} bars */
  set noteBars(bars) {
    this.#noteBars = bars;
    this.#mark();
  }

  /** Режим «слухаю»: курсор і стан подій; `null` прибирає всі позначки. @param {PracticeMarks | null} practice */
  set practice(practice) {
    this.#practice = practice;
    this.#markPractice();
  }

  get #container() {
    return /** @type {HTMLElement} */ (this.shadowRoot?.querySelector('.bars'));
  }

  #render() {
    const tab = this.#tab;
    if (!tab) {
      fill(this.#container);
      return;
    }
    fill(this.#container,
      ...tab.bars.map((bar) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'bar';
        button.setAttribute('data-bar', String(bar.index));
        const layout = layoutBar(bar, tab.tuning.length);
        // Назва кнопки коротка («Такт N»), лади — в описі: SVG усередині кнопки скрінрідер не читає.
        button.setAttribute('aria-description', barDescription(layout));
        button.append(barSvg(layout));
        return button;
      }),
    );
    this.#mark();
    this.#markPractice();
  }

  /** Виділення й позначки нотаток — лише атрибути наявних кнопок, без перемальовування SVG. */
  #mark() {
    const selection = this.#selection;
    for (const button of this.#container.querySelectorAll('button[data-bar]')) {
      const bar = Number(button.getAttribute('data-bar'));
      const selected = selection !== null && bar >= selection.from && bar <= selection.to;
      const hasNote = this.#noteBars.has(bar);
      button.setAttribute('aria-pressed', String(selected));
      button.classList.toggle('has-note', hasNote);
      button.setAttribute('aria-label', hasNote ? `Такт ${bar}, є нотатка` : `Такт ${bar}`);
    }
  }

  /** Курсор і стан подій — атрибути груп подій, без перемальовування SVG. Такт із курсором прокручується в поле зору. */
  #markPractice() {
    const container = this.#container;
    for (const group of container.querySelectorAll('g[data-event]')) {
      group.removeAttribute('data-cursor');
      group.removeAttribute('data-status');
      group.removeAttribute('data-polyphonic');
    }
    const practice = this.#practice;
    if (!practice?.cursor) this.#cursorBar = null;
    if (!practice) return;
    const at = (/** @type {number} */ bar, /** @type {number} */ event) => container.querySelector(`button[data-bar="${bar}"] g[data-event="${event}"]`);
    for (const e of practice.events) {
      const group = at(e.bar, e.event);
      if (e.status) group?.setAttribute('data-status', e.status);
      if (e.polyphonic) group?.setAttribute('data-polyphonic', '');
    }
    if (!practice.cursor) return;
    const cursor = at(practice.cursor.bar, practice.cursor.event);
    cursor?.setAttribute('data-cursor', '');
    // Прокручуємо лише на новий такт: інакше кожен відзвук чи зайва нота смикав би сторінку назад.
    if (practice.cursor.bar === this.#cursorBar) return;
    this.#cursorBar = practice.cursor.bar;
    cursor?.closest('button')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }
}

customElements.define('tab-view', TabView);
