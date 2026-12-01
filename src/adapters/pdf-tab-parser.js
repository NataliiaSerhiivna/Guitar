// Адаптер порту TabSource для векторних PDF (M2, ADR-0014). Читання — pdf/pdf-geometry.js (pdfjs),
// розкладка в таб — pdf/tab-layout.js (чисті функції). Результат — сирий таб: перевіряє TabValidator (ADR-0004).
import { readPdfGeometry } from './pdf/pdf-geometry.js';
import { layoutTab } from './pdf/tab-layout.js';

/** @typedef {import('../ports/tab-source.js').TabSource} TabSource */

/**
 * @returns {TabSource}
 */
export function createPdfTabParser() {
  return {
    async parse(bytes) {
      let pages;
      try {
        pages = await readPdfGeometry(bytes);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        return { kind: 'unreadable', message: `PDF не вдалося прочитати: ${reason}` };
      }
      return layoutTab(pages);
    },
  };
}
