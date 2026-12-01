// Спайк M7 (одноразовий, правила шарів не діють): той самий такт двома рендерерами.
// Міряємо: перший рендеринг, перефарбування однієї ноти (M10), переміщення курсора на подію (M9),
// і чи вдається взяти кольори з tokens.css. Результат — docs/research/tab-rendering.md, рішення — ADR-0023.
/* global document, performance, getComputedStyle, location, URLSearchParams */
import * as alphaTab from '@coderline/alphatab';
import fixture from '../../../test/fixtures/tabs/the-last-of-us-bars-1-4.json';

// ?bars=N — N тактів (4 такти фікстури по колу), щоб поміряти перефарбування на цілій пісні.
const BARS = Number(new URLSearchParams(location.search).get('bars') ?? 1);
const allBars = Array.from({ length: BARS }, (_, i) => ({ ...fixture.bars[i % 4], index: i + 1 }));
const bar = allBars[0];
const out = /** @type {HTMLElement} */ (document.getElementById('out'));
/** @type {Record<string, unknown>} */
const results = {};
const log = () => (out.textContent = JSON.stringify(results, null, 2));
const ms = (t0) => Math.round((performance.now() - t0) * 100) / 100;
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

// ---------------- Власний SVG ----------------
// Геометрія в одиницях viewBox, а не в px: розмір задає CSS контейнера.
const STEP = 10;
const LINE = 8;
function renderSvg(host, b) {
  const width = (b.events.length + 1) * STEP;
  const height = 7 * LINE;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `Такт ${b.index}`);
  svg.style.width = '100%';
  const style = document.createElementNS(ns, 'style');
  style.textContent = `
    line { stroke: var(--color-text-muted); stroke-width: 0.3; }
    text { fill: var(--color-text); font: 5px var(--font-mono); text-anchor: middle; dominant-baseline: central; }
    .bg { fill: var(--color-surface); }
    .hit text { fill: var(--color-success); } .miss text { fill: var(--color-danger); }
    .cursor { fill: var(--color-accent-soft); transition: transform var(--transition-fast); }`;
  svg.append(style);
  const cursor = document.createElementNS(ns, 'rect');
  cursor.setAttribute('class', 'cursor');
  cursor.setAttribute('width', String(STEP * 0.8));
  cursor.setAttribute('height', String(6 * LINE));
  cursor.setAttribute('y', String(LINE / 2));
  svg.append(cursor);
  for (let s = 1; s <= 6; s++) {
    const l = document.createElementNS(ns, 'line');
    l.setAttribute('x1', '0'); l.setAttribute('x2', String(width));
    l.setAttribute('y1', String(s * LINE)); l.setAttribute('y2', String(s * LINE));
    svg.append(l);
  }
  for (const x of [0, width]) {
    const l = document.createElementNS(ns, 'line');
    l.setAttribute('x1', String(x)); l.setAttribute('x2', String(x));
    l.setAttribute('y1', String(LINE)); l.setAttribute('y2', String(6 * LINE));
    svg.append(l);
  }
  for (const e of b.events) {
    const g = document.createElementNS(ns, 'g');
    g.dataset.event = String(e.index);
    for (const n of e.notes) {
      const ng = document.createElementNS(ns, 'g');
      ng.dataset.string = String(n.string);
      const x = (e.index + 1) * STEP;
      const y = n.string * LINE;
      const bg = document.createElementNS(ns, 'rect');
      bg.setAttribute('class', 'bg');
      bg.setAttribute('x', String(x - 3)); bg.setAttribute('y', String(y - 3));
      bg.setAttribute('width', '6'); bg.setAttribute('height', '6');
      const t = document.createElementNS(ns, 'text');
      t.setAttribute('x', String(x)); t.setAttribute('y', String(y));
      t.textContent = n.fret === undefined ? 'X' : String(n.fret);
      ng.append(bg, t);
      g.append(ng);
    }
    svg.append(g);
  }
  host.replaceChildren(svg);
  return {
    color: (event, string, cls) => svg.querySelector(`[data-event="${event}"] [data-string="${string}"]`).setAttribute('class', cls),
    moveCursor: (event) => cursor.setAttribute('transform', `translate(${(event + 1) * STEP - STEP * 0.4} 0)`),
    svg,
  };
}

{
  const host = document.getElementById('svg');
  const t0 = performance.now();
  const rs = allBars.map((b) => {
    const div = document.createElement('div');
    host.append(div);
    return renderSvg(div, b);
  });
  const r = rs[0];
  const first = ms(t0);
  const recolor = [];
  const cursor = [];
  for (let i = 0; i < 50; i++) {
    const e = bar.events[i % bar.events.length];
    let t = performance.now();
    r.color(e.index, e.notes[0].string, i % 2 ? 'miss' : 'hit');
    recolor.push(ms(t));
    t = performance.now();
    r.moveCursor(e.index);
    cursor.push(ms(t));
  }
  r.moveCursor(3);
  r.color(0, 1, 'hit');
  r.color(1, 2, 'miss');
  results.svg = {
    firstRenderMs: first,
    recolorMedianMs: median(recolor),
    cursorMedianMs: median(cursor),
    nodes: host.querySelectorAll('*').length,
    bars: BARS,
    tokensInside: getComputedStyle(r.svg.querySelector('text')).fill,
  };
  log();
}

// ---------------- alphaTab ----------------
// Ритму в табах немає (ADR-0006), а alphaTab без тривалостей не будує такт: даємо всім подіям восьму
// і приховуємо ритм на табі (rhythmMode Hidden). Розмір такту alphaTab тоді все одно перевіряє за тривалостями.
const DURATION = 8;
function toAlphaTex(bars, tuning) {
  const body = bars
    .map((b) =>
      b.events
        .map((e) => {
          const notes = e.notes.map((n) => `${n.fret ?? 'x'}.${n.string}`);
          return `${notes.length > 1 ? `(${notes.join(' ')})` : notes[0]}.${DURATION}`;
        })
        .join(' '),
    )
    .join(' | ');
  return `\\tuning ${tuning.map((t) => t.toLowerCase()).join(' ')} . ${body} |`;
}

/** Колір з tokens.css як рядок hex: alphaTab малює в SVG сам і var(--…) не розуміє. */
const token = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

{
  const host = /** @type {HTMLElement} */ (document.getElementById('at'));
  const tex = toAlphaTex(allBars, fixture.tuning);
  results.alphaTex = tex.slice(0, 160);
  const t0 = performance.now();
  const api = new alphaTab.AlphaTabApi(host, {
    core: { fontDirectory: '/node_modules/@coderline/alphatab/dist/font/', useWorkers: false, enableLazyLoading: false },
    display: {
      staveProfile: 'Tab',
      resources: {
        staffLineColor: token('--color-text-muted'),
        barSeparatorColor: token('--color-text-muted'),
        mainGlyphColor: token('--color-text'),
        secondaryGlyphColor: token('--color-text-muted'),
        scoreInfoColor: token('--color-text'),
      },
    },
    notation: { rhythmMode: 'Hidden' },
    player: { enablePlayer: false, enableCursor: true },
  });
  let renders = 0;
  api.renderFinished.on(() => {
    renders++;
    if (renders === 1) {
      results.alphaTab = { bars: BARS, firstRenderMs: ms(t0), errors: results.alphaTabErrors ?? null };
      log();
      measureAlphaTab(api, host);
    }
  });
  api.error.on((e) => {
    results.alphaTabErrors = String(e?.message ?? e);
    log();
  });
  api.tex(tex);
}

async function measureAlphaTab(api, host) {
  const score = api.score;
  const beats = score.tracks[0].staves[0].bars[0].voices[0].beats;
  // Курсор: alphaTab рухає свій курсор лише за MIDI-тіками (потрібен програвач). Без програвача —
  // власний оверлей за boundsLookup.
  const overlay = document.createElement('div');
  overlay.style.position = 'absolute';
  overlay.style.background = 'var(--color-accent-soft)';
  overlay.style.opacity = '0.6';
  overlay.style.pointerEvents = 'none';
  host.append(overlay);
  const cursor = [];
  for (let i = 0; i < 50; i++) {
    const t = performance.now();
    const bb = api.renderer.boundsLookup.findBeat(beats[i % beats.length]);
    const v = bb.visualBounds;
    overlay.style.transform = `translate(${v.x}px, ${bb.barBounds.masterBarBounds.visualBounds.y}px)`;
    overlay.style.width = `${v.w}px`;
    overlay.style.height = `${bb.barBounds.masterBarBounds.visualBounds.h}px`;
    cursor.push(ms(t));
  }
  // Перефарбування ноти: NoteStyle + повний перерендер (alphaTab не змінює окремий елемент SVG).
  const recolor = [];
  for (let i = 0; i < 10; i++) {
    const note = beats[i % beats.length].notes[0];
    note.style = new alphaTab.model.NoteStyle();
    note.style.colors.set(alphaTab.model.NoteSubElement.GuitarTabFretNumber, alphaTab.model.Color.fromJson(token(i % 2 ? '--color-danger' : '--color-success')));
    const t = performance.now();
    await new Promise((resolve) => {
      const off = api.renderFinished.on(() => {
        off?.();
        resolve();
      });
      api.render();
    });
    recolor.push(ms(t));
  }
  const svgs = host.querySelectorAll('svg');
  Object.assign(results.alphaTab, {
    cursorMedianMs: median(cursor),
    recolorMedianMs: median(recolor),
    recolorNote: 'NoteStyle → api.render(): перемальовується вся партитура',
    svgNodes: [...svgs].reduce((n, s) => n + s.querySelectorAll('*').length, 0),
    noteIdsInDom: host.querySelectorAll('[data-note], [id^="n"]').length,
    // скільки тактів alphaTab вважає «повними» за тривалостями
    barDurationTicks: score.masterBars[0].calculateDuration(),
    expectedTicks44: 3840,
  });
  log();
}
