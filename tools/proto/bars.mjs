// Прототип: межі тактів двома способами — (A) векторні тактові риски, (B) номери тактів у тексті.
import { loadPdf, pageGeometry } from './geom.mjs';

const near = (a, b, t) => Math.abs(a - b) <= t;

function clusterValues(values, tol) {
  const sorted = [...values].sort((a, b) => a.v - b.v);
  const groups = [];
  for (const it of sorted) {
    const g = groups.at(-1);
    if (g && it.v - g.last <= tol) { g.items.push(it); g.last = it.v; }
    else groups.push({ items: [it], last: it.v });
  }
  return groups.map((g) => ({ v: g.items.reduce((s, i) => s + i.v, 0) / g.items.length, items: g.items }));
}

/** Табулатурні стани: 6 горизонтальних рівнів з однаковим кроком. */
export function findTabStaves(boxes) {
  const hor = boxes.filter((b) => b.h < 1.5 && b.w > 3).map((b) => ({ v: (b.y0 + b.y1) / 2, b }));
  const levels = clusterValues(hor, 0.3)
    .map((l) => ({ y: l.v, len: l.items.reduce((s, i) => s + i.b.w, 0),
      x0: Math.min(...l.items.map((i) => i.b.x0)), x1: Math.max(...l.items.map((i) => i.b.x1)) }))
    .filter((l) => l.len > 60)
    .sort((a, b) => b.y - a.y);
  const staves = [];
  for (let i = 0; i + 5 < levels.length; i++) {
    const run = levels.slice(i, i + 6);
    const s = run[0].y - run[1].y;
    if (s < 4.5 || s > 12) continue; // нотний стан ~4.25, таб ~6–8
    const ok = run.every((l, k) => k === 0 || near(run[k - 1].y - l.y, s, 0.4));
    const sameX = run.every((l) => near(l.x0, run[0].x0, 15) && near(l.x1, run[0].x1, 15));
    if (ok && sameX) {
      staves.push({ rows: run.map((l) => l.y), spacing: s,
        x0: Math.min(...run.map((l) => l.x0)), x1: Math.max(...run.map((l) => l.x1)) });
      i += 5;
    }
  }
  return staves;
}

export function analyzePage(g) {
  let staves = findTabStaves(g.boxes);
  for (const st of staves) {
    const top = st.rows[0], bot = st.rows[5];
    // (A) риски: вертикалі, що накривають увесь таб-стан
    const vert = g.boxes.filter((b) => b.w < 4 && near(b.y1, top, 0.8) && near(b.y0, bot, 0.8)
      && b.x0 >= st.x0 - 3 && b.x1 <= st.x1 + 3);
    const xs = clusterValues(vert.map((b) => ({ v: (b.x0 + b.x1) / 2 })), 5).map((c) => c.v);
    if (!xs.length || xs[0] - st.x0 > 5) xs.unshift(st.x0);
    if (st.x1 - xs.at(-1) > 5) xs.push(st.x1);
    st.barlines = xs;
    // ноти: цифри / X / (n) на рядках струн
    st.notes = [];
    for (const t of g.text) {
      if (!/^(\d{1,2}|X|x|\(\d{1,2}\))$/.test(t.str)) continue;
      if (t.x < st.x0 - 2 || t.x > st.x1 + 2) continue;
      const cy = t.y + t.h * 0.35;
      const k = st.rows.findIndex((r) => near(r, cy, st.spacing * 0.3));
      if (k < 0) continue;
      st.notes.push({ string: k + 1, str: t.str, cx: t.x + t.w / 2, x: t.x, t });
    }
  }
  // сітки акордів теж мають 6 рівних ліній, але на їхніх рядках немає цифр ладів
  for (let i = staves.length - 1; i >= 0; i--) if (!staves[i].notes.length) staves.splice(i, 1);
  // (B) номери тактів: цифри, що не є нотами жодного стану, у смузі між цим станом і попереднім (вище)
  const noteItems = new Set(staves.flatMap((st) => st.notes.map((n) => n.t)));
  staves.forEach((st, i) => {
    const ceil = i > 0 ? staves[i - 1].rows[5] : Infinity;
    st.numbers = g.text.filter((t) => /^\d{1,3}$/.test(t.str) && !noteItems.has(t)
      && t.y > st.rows[0] + st.spacing && t.y < ceil && t.x >= st.x0 - 6 && t.x <= st.x1)
      .map((t) => ({ n: +t.str, x: t.x, y: t.y }));
    // рядок номерів: той y-рівень, де цифри стоять біля внутрішніх рисок (а не тріолі «3» над нотами)
    const inner = st.barlines.slice(1, -1);
    const rows = clusterValues(st.numbers.map((n) => ({ v: n.y, n })), 0.5);
    const score = (r) => r.items.filter((i) => inner.some((x) => i.n.x >= x - 5 && i.n.x <= x + 1)).length;
    const best = rows.sort((a, b) => score(b) - score(a) || a.v - b.v)[0];
    st.numbers = best ? best.items.map((i) => i.n) : [];
  });
  return staves;
}

/** Збирає такти: інтервали між рисками; номер такту з тексту (B), інакше — за лічильником. */
export function buildBars(pages) {
  const bars = [];
  const issues = [];
  let counter = 0;
  pages.forEach((staves, p) => staves.forEach((st, s) => {
    for (let i = 0; i + 1 < st.barlines.length; i++) {
      const [a, b] = [st.barlines[i], st.barlines[i + 1]];
      if (b - a < 8) continue;
      counter++;
      // найвищий номер над станом біля початку такту (номери стоять над системою)
      const labels = st.numbers.filter((n) => n.x >= a - 6 && n.x < b - 6).sort((m, n) => m.x - n.x);
      const label = labels.length ? labels[0].n : null;
      if (label !== null && label !== counter) issues.push(`p${p + 1} s${s + 1}: лічильник ${counter}, номер у тексті ${label}`);
      const notes = st.notes.filter((n) => n.cx > a && n.cx < b);
      const evs = clusterValues(notes.map((n) => ({ v: n.cx, n })), 3)
        .map((c) => c.items.map((i) => i.n).sort((x, y) => x.string - y.string));
      bars.push({ page: p + 1, staff: s + 1, counter, label, x: [a, b], events: evs });
    }
  }));
  return { bars, issues };
}

export async function analyzeFile(file) {
  const doc = await loadPdf(file);
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const st = analyzePage(await pageGeometry(doc, n));
    pages.push(st);
  }
  const res = buildBars(pages);
  const inBars = res.bars.reduce((s, b) => s + b.events.flat().length, 0);
  const allNotes = pages.flat().reduce((s, st) => s + st.notes.length, 0);
  const orphanNotes = allNotes - inBars;
  return { pages, ...res, numPages: doc.numPages, allNotes, orphanNotes };
}
