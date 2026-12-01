// Скільки нот надруковано на таб-станах PDF — знаменник метрики 3′ (docs/research/pdf-parser.md).
// Рахується з сирого тексту PDF **незалежно від парсера**: тут немає регулярних виразів токенів нот
// і немає правил парсера. Нота на папері — будь-який текстовий елемент, центр якого лежить на лінії
// струни таб-стану і шрифт якого не більший за ноти (медіана документа).
// Винятки лише типографічні: лад торкання штучного флажолета (`<24>`) надруковано дрібнішим шрифтом
// (5 pt проти 7 pt) у кутових дужках, а гліфи нотного шрифту (~17 pt), чий центр випадково на лінії, — більшим.
// Дрібна цифра без дужок — форшлаг, і це нота.
//
// Пошук ліній стану тут навмисно власний (а не findStaves парсера), щоб помилка парсера в пошуку
// станів не змінювала знаменник. Спільне з парсером лише читання PDF (pdf-geometry.js: pdfjs → текст і лінії).
import { readPdfGeometry } from '../../src/adapters/pdf/pdf-geometry.js';

/** @typedef {import('../../src/adapters/pdf/tab-layout.js').PageGeometry} PageGeometry */

/**
 * Лінії таб-станів сторінки: 6 горизонтальних рівнів з однаковим кроком, вирівняні по x.
 * @param {PageGeometry} page
 * @returns {{ rows: number[], spacing: number, x0: number, x1: number }[]}
 */
function tabStaffLines(page) {
  /** @type {{ y: number, len: number, x0: number, x1: number }[]} */
  const levels = [];
  const segments = page.boxes.filter((b) => b.y1 - b.y0 < 1.5 && b.x1 - b.x0 > 3)
    .map((b) => ({ y: (b.y0 + b.y1) / 2, x0: b.x0, x1: b.x1 }))
    .sort((a, b) => a.y - b.y);
  for (const s of segments) {
    const last = levels.at(-1);
    if (last && s.y - last.y <= 0.3) {
      last.len += s.x1 - s.x0;
      last.x0 = Math.min(last.x0, s.x0);
      last.x1 = Math.max(last.x1, s.x1);
    } else levels.push({ y: s.y, len: s.x1 - s.x0, x0: s.x0, x1: s.x1 });
  }
  const lines = levels.filter((l) => l.len > 60).sort((a, b) => b.y - a.y);
  const staves = [];
  for (let i = 0; i + 5 < lines.length; i++) {
    const run = lines.slice(i, i + 6);
    const gaps = run.slice(1).map((l, k) => run[k].y - l.y);
    if (gaps.some((g) => g < 4.5 || g > 12 || Math.abs(g - gaps[0]) > 0.4)) continue;
    staves.push({ rows: run.map((l) => l.y), spacing: gaps[0], x0: Math.min(...run.map((l) => l.x0)), x1: Math.max(...run.map((l) => l.x1)) });
    i += 5;
  }
  return staves;
}

/**
 * Надруковані ноти документа. Стани без жодної ноти (сітки акордів, порожні рядки) нот не додають,
 * тож відбирати їх тут не потрібно.
 * @param {PageGeometry[]} pages
 * @returns {{ count: number, touchMarkers: number }}
 */
export function countPrintedNotes(pages) {
  const onRows = pages.flatMap((page) => tabStaffLines(page).flatMap((st) => page.text.filter((t) => t.x >= st.x0 - 2
    && t.x <= st.x1 + 2 && st.rows.some((r) => Math.abs(r - (t.y + t.h * 0.35)) <= st.spacing * 0.3))));
  if (!onRows.length) return { count: 0, touchMarkers: 0 };
  // Медіана по всьому документу, а не по стану: у сітці акордів на лініях лише великі гліфи пальців,
  // і медіана сітки зробила б їх «нотами».
  const heights = onRows.map((t) => t.h).sort((a, b) => a - b);
  const median = heights[Math.floor(heights.length / 2)];
  let count = 0;
  let touchMarkers = 0;
  for (const t of onRows) {
    if (t.h > median * 1.5) continue; // гліф нотного шрифту (~17–27 pt), центр якого випав на лінію струни
    // Лад торкання — дрібний шрифт у кутових дужках `<24>`. Дрібна цифра без дужок — форшлаг, це нота.
    if (t.h < median * 0.85 && t.str.startsWith('<')) touchMarkers++;
    else count++;
  }
  return { count, touchMarkers };
}

/**
 * @param {Uint8Array} bytes PDF
 */
export async function printedNotesOf(bytes) {
  return countPrintedNotes(await readPdfGeometry(bytes));
}
