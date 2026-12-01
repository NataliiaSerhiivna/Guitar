// Для кожного <n> на рядку струни: висота шрифту, зазор до найближчої цифри ліворуч на тому ж рядку.
import { readFile } from 'node:fs/promises';
import { readPdfGeometry } from '../../src/adapters/pdf/pdf-geometry.js';
import { findStaves } from '../../src/adapters/pdf/tab-layout.js';
const pages = await readPdfGeometry(new Uint8Array(await readFile(process.argv[2])));
for (const g of pages) for (const st of findStaves(g.boxes)) {
  const onRow = (t) => st.rows.findIndex((r) => Math.abs(r - (t.y + t.h * 0.35)) <= st.spacing * 0.3);
  for (const h of g.text.filter((t) => /^<\d+>$/.test(t.str) && onRow(t) >= 0 && t.x > st.x0 && t.x < st.x1)) {
    const row = onRow(h);
    const left = g.text.filter((t) => /^\(?\d+\)?$/.test(t.str) && onRow(t) === row && t.x + t.w <= h.x + 0.5).sort((a, b) => b.x + b.w - (a.x + a.w))[0];
    console.log(`${h.str} h${h.h.toFixed(0)} зазор ${left ? (h.x - left.x - left.w).toFixed(1) + ' (цифра ' + left.str + ' h' + left.h.toFixed(0) + ')' : '—'}`);
  }
}
