// Адаптер порту TabSource для векторних PDF (M2, ADR-0014). Читання — pdf/pdf-geometry.js (pdfjs),
// розкладка в таб — pdf/tab-layout.js (чисті функції). Результат — сирий таб: перевіряє TabValidator (ADR-0004).
import { configurePdfWorker, readPdfGeometry, UNREADABLE_PDF_ERRORS } from './pdf/pdf-geometry.js';
import { layoutTab } from './pdf/tab-layout.js';

/** @typedef {import('../ports/tab-source.js').TabSource} TabSource */

/**
 * @param {{ workerSrc?: string, read?: typeof readPdfGeometry }} [options] `workerSrc` — URL worker-а pdfjs
 *   (у браузері обов'язковий, у Node не потрібен); `read` — підміна читання, лише для тестів
 * @returns {TabSource}
 */
export function createPdfTabParser({ workerSrc, read = readPdfGeometry } = {}) {
  if (workerSrc !== undefined) configurePdfWorker(workerSrc);
  return {
    async parse(bytes) {
      let pages;
      try {
        pages = await read(bytes);
      } catch (error) {
        // `unreadable` — лише властивість файлу. Помилка конфігурації чи коду має бути видно, а не
        // ховатися за «файл пошкоджено» (plan.md, «Знахідки» M2).
        if (!(error instanceof Error) || !UNREADABLE_PDF_ERRORS.includes(error.name)) throw error;
        return { kind: 'unreadable', message: `PDF не вдалося прочитати: ${error.message}` };
      }
      return layoutTab(pages);
    },
  };
}
