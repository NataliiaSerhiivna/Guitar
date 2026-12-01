import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readFile } from 'node:fs/promises';
const [file, pageNo = '1'] = process.argv.slice(2);
const doc = await getDocument({ data: new Uint8Array(await readFile(file)), verbosity: 0 }).promise;
console.log('pages', doc.numPages);
const page = await doc.getPage(+pageNo);
const tc = await page.getTextContent();
for (const it of tc.items) {
  if (!it.str.trim()) continue;
  const [, , , , x, y] = it.transform;
  console.log(x.toFixed(1).padStart(6), y.toFixed(1).padStart(6), (it.height||0).toFixed(1), JSON.stringify(it.str), it.fontName);
}
