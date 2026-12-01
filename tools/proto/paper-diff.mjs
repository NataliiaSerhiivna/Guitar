// Елементи тексту на лініях струн, які незалежний лічильник рахує нотами, а парсер — ні (за str і округленим x,y).
import { readFile } from 'node:fs/promises';
import { readPdfGeometry } from '../../src/adapters/pdf/pdf-geometry.js';
import { findStaves, findNotes } from '../../src/adapters/pdf/tab-layout.js';
const pages = await readPdfGeometry(new Uint8Array(await readFile(process.argv[2])));
const counts = new Map();
pages.forEach((g, p) => {
  for (const st of findStaves(g.boxes)) {
    const seen = new Set(findNotes(st, g.text).map((n) => n.item));
    for (const t of g.text) {
      const onRow = st.rows.some((r) => Math.abs(r - (t.y + t.h * 0.35)) <= st.spacing * 0.3) && t.x >= st.x0 - 2 && t.x <= st.x1 + 2;
      if (onRow && !seen.has(t) && t.h < 12) { const k = `p${p + 1} стан x${st.x0.toFixed(0)}–${st.x1.toFixed(0)} ${JSON.stringify(t.str)} h${t.h.toFixed(0)}`; counts.set(k, (counts.get(k) ?? 0) + 1); }
    }
  }
});
for (const [k, c] of counts) console.log(c, k);
