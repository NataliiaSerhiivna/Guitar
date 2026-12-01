// Де стоять позначки прийомів відносно таб-стану: dy у кроках стану від верхньої лінії, найближчі ноти зліва/справа.
import { loadPdf, pageGeometry } from './geom.mjs';
import { analyzePage } from './bars.mjs';
const [file, ...want] = process.argv.slice(2);
const doc = await loadPdf(file);
for (let p = 1; p <= doc.numPages; p++) {
  const g = await pageGeometry(doc, p);
  const staves = analyzePage(g);
  for (const t of g.text) {
    if (!want.some((w) => t.str === w || (w === '<n>' && /^<\d+>$/.test(t.str)) || (w === '(' && /^[()]/.test(t.str)))) continue;
    const st = staves.find((s) => t.y > s.rows[5] - 30 && t.y < s.rows[0] + 30 && t.x >= s.x0 - 5 && t.x <= s.x1);
    if (!st) { console.log(`p${p} ${t.str} @${t.x.toFixed(0)},${t.y.toFixed(0)} — поза станом`); continue; }
    const dy = (t.y - st.rows[0]) / st.spacing;
    const L = st.notes.filter((n) => n.cx < t.x).sort((a, b) => b.cx - a.cx)[0];
    const R = st.notes.filter((n) => n.cx > t.x + t.w).sort((a, b) => a.cx - b.cx)[0];
    console.log(`p${p} ${JSON.stringify(t.str)} h${t.h} x${t.x.toFixed(0)}–${(t.x + t.w).toFixed(0)} dy=${dy.toFixed(2)}  ліва ${L ? L.string + ':' + L.str + '@' + L.cx.toFixed(0) : '—'}  права ${R ? R.string + ':' + R.str + '@' + R.cx.toFixed(0) : '—'}`);
  }
}
