// Еталон 2 (M2): метрики парсера PDF проти .gp (docs/research/pdf-parser.md, розділи 2–4).
// Спільна логіка для тестів (test/adapters/pdf-tab-parser.test.js) і скриптів (tools/compare-gp.mjs).
// .gp читає alphaTab (devDependency, лише тести й tools). Метрики рахуються окремо,
// щоб помилка одного кроку не маскувала інші.
import * as alphaTab from '@coderline/alphatab';

/**
 * Нота еталона: струна в нашій нумерації (1 — найтонша), лад або 'X' для заглушеної.
 * @typedef {{ string: number, fret: number | 'X', tie: boolean, ghost: boolean, techniques: string[] }} RefNote
 */

/**
 * Прийоми ноти .gp у словнику нашої моделі. Прийом записується в ноту, **куди приходять**
 * (як у парсері, src/adapters/pdf/tab-layout.js, таблиця MARKS): hammer/pull/slide — у ноту-призначення.
 * `parenthesized` тут не ставиться: він залежить від того, чи надруковано ноту (див. techniquesMetric).
 * @param {any} n нота alphaTab
 * @returns {string[]}
 */
function refTechniques(n) {
  /** @type {[boolean, string][]} */
  const table = [
    [Boolean(n.slideOrigin), 'slide'],
    [Boolean(n.hammerPullOrigin) && n.fret >= n.hammerPullOrigin.fret, 'hammer'],
    [Boolean(n.hammerPullOrigin) && n.fret < n.hammerPullOrigin.fret, 'pull'],
    [Boolean(n.hasBend), 'bend'],
    [n.harmonicType === 1, 'harmonic'],
    [n.harmonicType > 1, 'artificial-harmonic'],
    [Boolean(n.isDead), 'mute'],
  ];
  return table.filter(([on]) => on).map(([, t]) => t);
}

/**
 * Такти першої доріжки .gp як події з нотами. Форшлаг — окрема подія перед основною нотою:
 * у .gp він має той самий `displayStart`, але на папері стоїть окремо (research, розділ 3).
 * @param {Uint8Array} bytes
 * @returns {RefNote[][][]}
 */
export function readGpBars(bytes) {
  const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, new alphaTab.Settings());
  const staff = score.tracks[0].staves[0];
  const strings = staff.tuning.length;
  return staff.bars.map((bar) => {
    /** @type {Map<number, RefNote[]>} */
    const byKey = new Map();
    for (const voice of bar.voices) for (const beat of voice.beats) {
      if (!beat.notes.length) continue;
      const key = beat.displayStart * 2 + (beat.graceType > 0 ? 0 : 1);
      const list = byKey.get(key) ?? [];
      list.push(...beat.notes.map((n) => ({
        string: strings + 1 - n.string,
        fret: n.isDead ? /** @type {const} */ ('X') : n.fret,
        tie: n.isTieDestination,
        ghost: n.isGhost,
        techniques: refTechniques(n),
      })));
      byKey.set(key, list);
    }
    return [...byKey.entries()].sort((a, b) => a[0] - b[0]).map(([, notes]) => notes);
  });
}

/** @param {{ string: number, fret?: number | 'X' }} n */
const keyOf = (n) => `${n.string}:${n.fret ?? 'X'}`;

/**
 * Парсер → ті самі структури, що й еталон.
 * @param {import('../../src/ports/tab-source.js').ParsedTab} tab
 */
export function tabBars(tab) {
  return tab.bars.map((b) => b.events.map((e) => e.notes.map((n) => ({ string: n.string, fret: n.fret ?? 'X', techniques: n.techniques }))));
}

/**
 * Зіставлення нот одного такту як мультимножин (струна, лад), детерміноване (не залежить від порядку тексту в PDF).
 * Прохід 1: у межах пари (струна, лад) нота еталона бере ноту парсера «свого виду»: ghost або продовження
 * ліги — ноту в дужках (`parenthesized`), звичайна — ноту без дужок. Прохід 2: решта бере будь-яку,
 * спершу звичайні ноти, потім продовження ліг, тож пропущеними лишаються саме продовження.
 * @param {RefNote[]} ref
 * @param {{ string: number, fret: number | 'X', techniques: string[] }[]} got
 */
function matchBar(ref, got) {
  /** @type {Map<string, typeof got>} */
  const pool = new Map();
  for (const n of got) pool.set(keyOf(n), [...(pool.get(keyOf(n)) ?? []), n]);
  /** @type {{ ref: RefNote, got: typeof got[number] }[]} */
  const pairs = [];
  const ordered = [...ref].sort((a, b) => Number(a.tie) - Number(b.tie));
  /** @type {RefNote[]} */
  const rest = [];
  for (const r of ordered) {
    const list = pool.get(keyOf(r)) ?? [];
    const wantParen = r.tie || r.ghost;
    const k = list.findIndex((g) => g.techniques.includes('parenthesized') === wantParen);
    if (k >= 0) pairs.push({ ref: r, got: list.splice(k, 1)[0] });
    else rest.push(r);
  }
  /** @type {RefNote[]} */
  const missed = [];
  for (const r of rest) {
    const list = pool.get(keyOf(r));
    if (list?.length) pairs.push({ ref: r, got: /** @type {typeof got[number]} */ (list.shift()) });
    else missed.push(r);
  }
  const extra = [...pool.values()].flat();
  return { pairs, missed, extra };
}

/**
 * Усі метрики розділу 2 research/pdf-parser.md.
 * `printedCount` — скільки нот надруковано на папері, пораховано незалежно від парсера
 * (tools/lib/printed-notes.mjs). Це знаменник 3′. Старий знаменник («нот .gp мінус продовження ліг,
 * яких парсер не знайшов») лишено як `notesPrintedOld` лише для порівняння: він залежав від парсера.
 * @param {RefNote[][][]} ref
 * @param {{ string: number, fret: number | 'X', techniques: string[] }[][][]} got
 * @param {number} printedCount
 */
export function compareWithReference(ref, got, printedCount) {
  const nBars = Math.max(ref.length, got.length);
  let bounds = 0, completeBars = 0, eventsOk = 0, eventsTotal = 0, notesOk = 0, refNotes = 0, extra = 0, unprinted = 0;
  /** @type {string[]} */
  const expectedTech = [];
  /** @type {string[]} */
  const gotTech = [];
  const strings = (/** @type {{ string: number }[]} */ ev) => ev.map((n) => n.string).sort().join(',');

  for (let i = 0; i < nBars; i++) {
    const r = ref[i] ?? [], g = got[i] ?? [];
    const m = matchBar(r.flat(), g.flat());
    if (ref[i] && got[i] && !m.extra.length) bounds++;
    if (ref[i] && got[i] && r.flat().length === g.flat().length) completeBars++;
    eventsTotal += Math.max(r.length, g.length);
    for (let k = 0; k < Math.min(r.length, g.length); k++) if (strings(r[k]) === strings(g[k])) eventsOk++;
    refNotes += r.flat().length;
    notesOk += m.pairs.length;
    extra += m.extra.length;
    unprinted += m.missed.filter((n) => n.tie).length;

    // Прийоми — лише на надрукованих нотах. Надрукована нота в дужках еталона: ghost або продовження ліги.
    for (const { ref: rn, got: gn } of m.pairs) {
      const want = [...rn.techniques, ...(rn.ghost || rn.tie ? ['parenthesized'] : [])];
      want.forEach((t) => expectedTech.push(`${i}|${keyOf(rn)}|${t}`));
      gn.techniques.forEach((t) => gotTech.push(`${i}|${keyOf(gn)}|${t}`));
    }
    m.extra.forEach((gn) => gn.techniques.forEach((t) => gotTech.push(`${i}|${keyOf(gn)}|${t}`)));
  }

  const techHits = countHits(expectedTech, gotTech);
  /** @type {Record<string, { expected: number, found: number, hits: number }>} */
  const byTechnique = {};
  for (const t of new Set([...expectedTech, ...gotTech].map((k) => k.split('|')[2]))) {
    const e = expectedTech.filter((k) => k.endsWith(`|${t}`));
    const f = gotTech.filter((k) => k.endsWith(`|${t}`));
    byTechnique[t] = { expected: e.length, found: f.length, hits: countHits(e, f) };
  }

  return {
    bars: { ref: ref.length, got: got.length },
    bounds: { ok: bounds, total: nBars },
    completeBars: { ok: completeBars, total: nBars },
    events: { ok: eventsOk, total: eventsTotal },
    notesAll: { ok: notesOk, total: refNotes, extra },
    notesPrinted: { ok: notesOk, total: printedCount },
    notesPrintedOld: { ok: notesOk, total: refNotes - unprinted },
    techniques: { hits: techHits, expected: expectedTech.length, found: gotTech.length },
    byTechnique,
  };
}

/**
 * Скільки елементів першої мультимножини є в другій.
 * @param {string[]} a
 * @param {string[]} b
 */
function countHits(a, b) {
  /** @type {Map<string, number>} */
  const bag = new Map();
  for (const k of b) bag.set(k, (bag.get(k) ?? 0) + 1);
  let hits = 0;
  for (const k of a) {
    const c = bag.get(k) ?? 0;
    if (c > 0) { hits++; bag.set(k, c - 1); }
  }
  return hits;
}
