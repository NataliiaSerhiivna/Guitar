// Витягує з PDF-сторінки текст і прямокутники-обрамлення векторних підшляхів у координатах сторінки.
import { getDocument, OPS, Util } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readFile } from 'node:fs/promises';

const ARGC = { 13: 2, 14: 2, 15: 6, 16: 4, 17: 4, 18: 0, 19: 4 };

export async function loadPdf(file) {
  return getDocument({ data: new Uint8Array(await readFile(file)), verbosity: 0 }).promise;
}

export async function pageGeometry(doc, n) {
  const page = await doc.getPage(n);
  const tc = await page.getTextContent();
  const text = tc.items.filter((it) => it.str.trim()).map((it) => ({
    str: it.str.trim(), x: it.transform[4], y: it.transform[5], h: it.height, w: it.width, font: it.fontName,
  }));
  const ol = await page.getOperatorList();
  const boxes = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  const stack = [];
  for (let i = 0; i < ol.fnArray.length; i++) {
    const fn = ol.fnArray[i], a = ol.argsArray[i];
    if (fn === OPS.save) stack.push(ctm);
    else if (fn === OPS.restore) ctm = stack.pop() ?? ctm;
    else if (fn === OPS.transform) ctm = Util.transform(ctm, a);
    else if (fn === OPS.constructPath) {
      const [ops, coords] = a;
      let k = 0, pts = [];
      const flush = () => { if (pts.length > 1) boxes.push(bbox(pts)); pts = []; };
      for (const op of ops) {
        const c = coords.slice(k, k + ARGC[op]); k += ARGC[op];
        if (op === 13) { flush(); pts.push(Util.applyTransform([c[0], c[1]], ctm)); }
        else if (op === 19) { flush(); const [x, y, w, h] = c;
          pts = [[x, y], [x + w, y + h]].map((p) => Util.applyTransform(p, ctm)); flush(); }
        else if (op === 18) { /* closePath */ }
        else for (let j = 0; j < c.length; j += 2) pts.push(Util.applyTransform([c[j], c[j + 1]], ctm));
      }
      flush();
    }
  }
  const vp = page.getViewport({ scale: 1 });
  return { text, boxes, width: vp.width, height: vp.height };
}

function bbox(pts) {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  return { x0, x1, y0, y1, w: x1 - x0, h: y1 - y0 };
}
