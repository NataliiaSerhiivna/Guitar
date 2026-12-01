// Метрики парсера PDF проти .gp (еталон 2 M2, docs/research/pdf-parser.md).
// Запуск: node tools/compare-gp.mjs <файл.pdf> <файл.gp> [--proto]
// --proto — порахувати ті самі метрики (tools/lib) на виході прототипу (tools/proto/bars.mjs),
// щоб звірити з числами, які раніше рахував скрипт прототипу tools/proto/compare-gp.mjs.
import { readFile } from 'node:fs/promises';
import { createPdfTabParser } from '../src/adapters/pdf-tab-parser.js';
import { readGpBars, tabBars, compareWithReference } from './lib/gp-metrics.mjs';
import { printedNotesOf } from './lib/printed-notes.mjs';
import { analyzeFile } from './proto/bars.mjs';

const [pdf, gp, flag] = process.argv.slice(2);
const bytes = new Uint8Array(await readFile(pdf));

/** Прототип → структури tools/lib. Прийомів прототип не розпізнає, тож techniques порожні. */
async function protoBars() {
  const r = await analyzeFile(pdf);
  return r.bars.map((b) => b.events.map((ev) => ev.map((n) => ({
    string: n.string, fret: /x/i.test(n.str) ? /** @type {const} */ ('X') : Number(n.str.replace(/\D/g, '')), techniques: [],
  }))));
}

async function parserBars() {
  const parsed = await createPdfTabParser().parse(bytes);
  if (parsed.kind !== 'tab') throw new Error(parsed.kind);
  return tabBars(parsed.tab);
}

const got = flag === '--proto' ? await protoBars() : await parserBars();
const printed = await printedNotesOf(bytes);
const m = compareWithReference(readGpBars(new Uint8Array(await readFile(gp))), got, printed.count);
const pct = (/** @type {number} */ a, /** @type {number} */ b) => (b ? `${a}/${b} = ${((100 * a) / b).toFixed(1)} %` : '—');
console.log(`${flag === '--proto' ? 'ПРОТОТИП' : 'ПАРСЕР'}; тактів .gp ${m.bars.ref}, PDF ${m.bars.got}; надруковано нот ${printed.count} (ладів торкання ${printed.touchMarkers})`);
console.log(`0. межі тактів              ${pct(m.bounds.ok, m.bounds.total)}`);
console.log(`1. повнота нот у такті      ${pct(m.completeBars.ok, m.completeBars.total)}`);
console.log(`2. групування в події       ${pct(m.events.ok, m.events.total)}`);
console.log(`3. струна і лад (усі .gp)   ${pct(m.notesAll.ok, m.notesAll.total)}; зайвих ${m.notesAll.extra}`);
console.log(`3'. надруковані (папір)     ${pct(m.notesPrinted.ok, m.notesPrinted.total)}`);
console.log(`3'old. старий знаменник     ${pct(m.notesPrintedOld.ok, m.notesPrintedOld.total)}`);
console.log(`4. прийоми: повнота ${pct(m.techniques.hits, m.techniques.expected)}, точність ${pct(m.techniques.hits, m.techniques.found)}`);
for (const [t, s] of Object.entries(m.byTechnique)) console.log(`   ${t.padEnd(20)} очікувано ${s.expected}, знайдено ${s.found}, збіг ${s.hits}`);
