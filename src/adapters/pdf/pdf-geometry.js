// Читання PDF через pdfjs-dist: текст із координатами + прямокутники-обрамлення векторних підшляхів
// у координатах сторінки (ADR-0014: тактові риски — векторна графіка). Єдине місце, що знає про pdfjs.
// Legacy-збірка pdfjs працює і в Node (тести без браузера), і в браузері; worker для браузера — M6.
import { getDocument, OPS, Util } from 'pdfjs-dist/legacy/build/pdf.mjs';

/** @typedef {import('./tab-layout.js').PageGeometry} PageGeometry */
/** @typedef {import('./tab-layout.js').Box} Box */

/** Скільки чисел бере кожна команда шляху в constructPath (коди з pdfjs OPS). */
const PATH_ARGS = {
  [OPS.moveTo]: 2,
  [OPS.lineTo]: 2,
  [OPS.curveTo]: 6,
  [OPS.curveTo2]: 4,
  [OPS.curveTo3]: 4,
  [OPS.closePath]: 0,
  [OPS.rectangle]: 4,
};

/**
 * @param {number[][]} points
 * @returns {Box}
 */
function boundingBox(points) {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}

/**
 * Прямокутники підшляхів з операторів сторінки. Матриця трансформацій відстежується
 * через save/restore/transform, бо Guitar Pro малює частину графіки в перевернутих координатах.
 * @param {{ fnArray: number[], argsArray: any[] }} ops
 * @returns {Box[]}
 */
function pathBoxes(ops) {
  /** @type {Box[]} */
  const boxes = [];
  /** @type {number[]} */
  let ctm = [1, 0, 0, 1, 0, 0];
  /** @type {number[][]} */
  const stack = [];
  /** Дія для оператора; інші оператори пропускаються. */
  const handlers = {
    [OPS.save]: () => stack.push(ctm),
    [OPS.restore]: () => { ctm = stack.pop() ?? ctm; },
    [OPS.transform]: (/** @type {number[]} */ m) => { ctm = Util.transform(ctm, m); },
    [OPS.constructPath]: (/** @type {[number[], number[]]} */ [commands, coords]) => {
      let k = 0;
      /** @type {number[][]} */
      let points = [];
      const flush = () => {
        if (points.length > 1) boxes.push(boundingBox(points));
        points = [];
      };
      for (const op of commands) {
        const c = coords.slice(k, k + PATH_ARGS[op]);
        k += PATH_ARGS[op];
        if (op === OPS.moveTo) flush();
        if (op === OPS.rectangle) {
          flush();
          const [x, y, w, h] = c;
          points = [Util.applyTransform([x, y], ctm), Util.applyTransform([x + w, y + h], ctm)];
          flush();
          continue;
        }
        for (let j = 0; j < c.length; j += 2) points.push(Util.applyTransform([c[j], c[j + 1]], ctm));
      }
      flush();
    },
  };
  ops.fnArray.forEach((fn, i) => handlers[fn]?.(ops.argsArray[i]));
  return boxes;
}

/**
 * Усі сторінки PDF як геометрія для tab-layout.js.
 * @param {Uint8Array} bytes
 * @returns {Promise<PageGeometry[]>}
 */
export async function readPdfGeometry(bytes) {
  // pdfjs забирає буфер собі (transfer), тож передаємо копію, щоб не зіпсувати дані того, хто викликав.
  const doc = await getDocument({ data: bytes.slice(), verbosity: 0, isEvalSupported: false }).promise;
  try {
    /** @type {PageGeometry[]} */
    const pages = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const text = content.items
        .filter((it) => 'str' in it && it.str.trim())
        .map((it) => {
          const item = /** @type {import('pdfjs-dist/types/src/display/api').TextItem} */ (it);
          return { str: item.str.trim(), x: item.transform[4], y: item.transform[5], w: item.width, h: item.height };
        });
      const ops = await page.getOperatorList();
      // Матриці form XObject не застосовуються (у 14 PDF джерела їх немає); розкладка лише попереджає.
      const formXObjects = ops.fnArray.filter((fn) => fn === OPS.paintFormXObjectBegin).length;
      pages.push({ text, boxes: pathBoxes(ops), formXObjects });
    }
    return pages;
  } finally {
    await doc.destroy();
  }
}
