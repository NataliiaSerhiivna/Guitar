// Огляд для рішень після /code-review: кандидати в таб-стани (ширина, крок, ноти, риски, «TAB»),
// <n> (висота шрифту, AH поруч), form XObject у потоці операторів.
import { readFile } from 'node:fs/promises';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readPdfGeometry } from '../../src/adapters/pdf/pdf-geometry.js';
import { findStaves, findBarlines, findNotes } from '../../src/adapters/pdf/tab-layout.js';
const [file] = process.argv.slice(2);
const bytes = new Uint8Array(await readFile(file));
const doc = await getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
let forms = 0;
for (let p = 1; p <= doc.numPages; p++) forms += (await (await doc.getPage(p)).getOperatorList()).fnArray.filter((f) => f === OPS.paintFormXObjectBegin).length;
const pages = await readPdfGeometry(bytes);
const out = [];
pages.forEach((g, p) => {
  for (const st of findStaves(g.boxes)) {
    const notes = findNotes(st, g.text).length;
    const bl = findBarlines(st, g.boxes).length;
    const tab = g.text.some((t) => /^TAB$/i.test(t.str) && t.y < st.rows[0] + 5 && t.y > st.rows[5] - 10);
    out.push(`p${p + 1} x${st.x0.toFixed(0)}–${st.x1.toFixed(0)} w${(st.x1 - st.x0).toFixed(0)} крок ${st.spacing.toFixed(2)} нот ${notes} рисок ${bl} TAB:${tab}`);
  }
  for (const t of g.text.filter((t) => /^<\d+>$/.test(t.str))) {
    const ah = g.text.some((a) => a.str === 'AH' && Math.abs(a.x - t.x) < 20 && a.y > t.y && a.y - t.y < 25);
    out.push(`  <n> ${t.str} h${t.h.toFixed(0)} AH:${ah}`);
  }
});
console.log(`forms ${forms}`); console.log(out.join('\n'));
