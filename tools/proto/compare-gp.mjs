// Порівнює прототип парсера PDF з .gp за метриками з docs/research/pdf-parser.md, розділ 2.
// Запуск: node tools/proto/compare-gp.mjs <файл.pdf> <файл.gp>
import * as alphaTab from '@coderline/alphatab';
import { readFile } from 'node:fs/promises';
import { analyzeFile } from './bars.mjs';

const [pdfFile, gpFile] = process.argv.slice(2);

// ---------- .gp → такти з подіями { notes: [{string, fret, techniques, tie, ghost}] }
const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(await readFile(gpFile)), new alphaTab.Settings());
const staff = score.tracks[0].staves[0];
const strings = staff.tuning.length;

function gpTechniques(n) {
  const t = [];
  if (n.slideOutType) t.push('slide');
  if (n.isHammerPullDestination) t.push(n.fret >= n.hammerPullOrigin.fret ? 'hammer' : 'pull');
  if (n.hasBend) t.push('bend');
  if (n.harmonicType === 1) t.push('harmonic'); // HarmonicType.Natural
  else if (n.harmonicType > 1) t.push('artificial-harmonic');
  if (n.isDead) t.push('mute');
  if (n.isGhost) t.push('ghost');
  return t;
}

const gpBars = staff.bars.map((bar) => {
  // Форшлаг (graceType > 0) має той самий displayStart, що й основна нота, але на папері це окрема подія перед нею.
  // Тому ключ події — (displayStart, форшлаг чи ні), а форшлаг сортується перед основною нотою.
  const byStart = new Map();
  for (const v of bar.voices) for (const b of v.beats) {
    if (!b.notes.length) continue;
    const key = b.displayStart * 2 + (b.graceType > 0 ? 0 : 1);
    const list = byStart.get(key) ?? [];
    list.push(...b.notes.map((n) => ({
      string: strings + 1 - n.string, fret: n.isDead ? 'X' : n.fret,
      techniques: gpTechniques(n), tie: n.isTieDestination, ghost: n.isGhost,
    })));
    byStart.set(key, list);
  }
  return [...byStart.entries()].sort((a, b) => a[0] - b[0]).map(([, notes]) => notes);
});

// ---------- PDF (прототип) → ті самі структури
const r = await analyzeFile(pdfFile);
const pdfBars = r.bars.map((b) => b.events.map((ev) => ev.map((n) => ({
  string: n.string, fret: /x/i.test(n.str) ? 'X' : +n.str.replace(/\D/g, ''),
  paren: n.str.startsWith('('), techniques: [],
}))));

const count = (bars, i) => (bars[i] ?? []).flat().length;
const nBars = Math.max(gpBars.length, pdfBars.length);

// 1. Повнота нот у такті (до 2026-12-01 називалася «межі тактів»): кількість нот у такті збігається з .gp
let barsOk = 0;
for (let i = 0; i < nBars; i++) if (gpBars[i] && pdfBars[i] && count(gpBars, i) === count(pdfBars, i)) barsOk++;

// 0. Межі тактів: такт правильний, якщо жодна нота PDF у ньому не зайва відносно такту .gp з тим самим номером.
// Якби межа стояла не там, ноти сусіднього такту стали б зайвими. Відсутній або зайвий такт — помилка.
let boundsOk = 0;
for (let i = 0; i < nBars; i++) {
  if (!gpBars[i] || !pdfBars[i]) continue;
  const bag = new Map();
  for (const n of gpBars[i].flat()) bag.set(`${n.string}:${n.fret}`, (bag.get(`${n.string}:${n.fret}`) ?? 0) + 1);
  let extraHere = 0;
  for (const n of pdfBars[i].flat()) { const k = `${n.string}:${n.fret}`; if (bag.get(k) > 0) bag.set(k, bag.get(k) - 1); else extraHere++; }
  if (!extraHere) boundsOk++;
}

// 2. Групування в події
let evOk = 0, evTotal = 0;
const strSet = (ev) => ev.map((n) => n.string).sort().join(',');
for (let i = 0; i < nBars; i++) {
  const g = gpBars[i] ?? [], p = pdfBars[i] ?? [];
  evTotal += Math.max(g.length, p.length);
  for (let k = 0; k < Math.min(g.length, p.length); k++) if (strSet(g[k]) === strSet(p[k])) evOk++;
}

// 3. Струна і лад (мультимножини в такті)
let noteOk = 0, gpNotes = 0, extra = 0;
const perBarMiss = [];
for (let i = 0; i < nBars; i++) {
  const g = (gpBars[i] ?? []).flat(), p = (pdfBars[i] ?? []).flat();
  gpNotes += g.length;
  const bag = new Map();
  for (const n of p) bag.set(`${n.string}:${n.fret}`, (bag.get(`${n.string}:${n.fret}`) ?? 0) + 1);
  let ok = 0;
  const missed = [];
  // Спершу звичайні ноти, потім продовження ліг: лічба та сама, а в діагностиці пропущеними позначаються саме продовження.
  for (const n of [...g].sort((a, b) => a.tie - b.tie)) {
    const k = `${n.string}:${n.fret}`;
    if (bag.get(k) > 0) { bag.set(k, bag.get(k) - 1); ok++; } else missed.push(k + (n.tie ? 'T' : ''));
  }
  const ex = [...bag.entries()].flatMap(([k, c]) => Array(c).fill(k));
  noteOk += ok; extra += ex.length;
  if (missed.length || ex.length) perBarMiss.push(`такт ${i + 1}: пропущено [${missed.join(' ')}], зайві [${ex.join(' ')}]`);
}

// 4. Техніки
const techTuples = (bars) => bars.flatMap((bar, i) => bar.flat().flatMap((n) => n.techniques.map((t) => `${i}|${n.string}|${n.fret}|${t}`)));
const gT = techTuples(gpBars), pT = techTuples(pdfBars);
const pSet = new Set(pT);
const techHit = gT.filter((t) => pSet.has(t)).length;

const pct = (a, b) => (b ? ((100 * a) / b).toFixed(1) + ' %' : '—');
console.log(`Тактів: .gp ${gpBars.length}, PDF ${pdfBars.length}`);
console.log(`0. Межі тактів:        ${boundsOk}/${nBars} = ${pct(boundsOk, nBars)}`);
console.log(`1. Повнота нот у такті: ${barsOk}/${nBars} = ${pct(barsOk, nBars)}`);
console.log(`2. Групування в події: ${evOk}/${evTotal} = ${pct(evOk, evTotal)}`);
console.log(`3. Струна і лад:       ${noteOk}/${gpNotes} = ${pct(noteOk, gpNotes)}; зайвих нот парсера ${extra}`);
console.log(`4. Техніки:            повнота ${techHit}/${gT.length} = ${pct(techHit, gT.length)}, точність ${pct(techHit, pT.length)} (розпізнано ${pT.length})`);

// Діагностика: скільки нот .gp — продовження ліги
const ties = gpBars.flat(2).filter((n) => n.tie).length;
console.log(`\nДіагностика: нот-продовжень ліги в .gp ${ties} з ${gpNotes}`);
perBarMiss.forEach((l) => console.log('  ' + l));
const missed = perBarMiss.join(' ').match(/пропущено \[([^\]]*)\]/g).flatMap((m) => m.slice(11, -1).split(' ').filter(Boolean));
const unprinted = missed.filter((k) => k.endsWith('T')).length; // продовження ліги без відповідника на папері
console.log(`3'. Струна і лад, лише надруковані ноти: ${noteOk}/${gpNotes - unprinted} = ${pct(noteOk, gpNotes - unprinted)}`);
console.log(`  пропущено всього ${missed.length}: продовжень ліги ${missed.filter((k) => k.endsWith('T')).length}, X ${missed.filter((k) => k.includes(':X') && !k.endsWith('T')).length}, інших ${missed.filter((k) => !k.endsWith('T') && !k.includes(':X')).length}`);

// ---------- Правило дужок: той самий лад на тій самій струні, що й попередня нота → ліга, інакше ghost
console.log('\nПравило дужок (кожна нота PDF у дужках, звірка з тією ж нотою в .gp):');
const stats = { tieOk: 0, ghostOk: 0, tieWrong: 0, ghostWrong: 0, unmatched: 0 };
const lastOnString = new Map();
pdfBars.forEach((bar, i) => bar.forEach((ev) => {
  for (const n of ev) {
    if (n.paren) {
      const prev = lastOnString.get(n.string);
      const predicted = prev === n.fret ? 'tie' : 'ghost';
      const gpN = (gpBars[i] ?? []).flat().filter((g) => g.string === n.string && g.fret === n.fret);
      const actual = gpN.some((g) => g.tie) ? 'tie' : gpN.some((g) => g.ghost) ? 'ghost' : null;
      if (!actual) { stats.unmatched++; console.log(`  такт ${i + 1} ${n.string}:(${n.fret}) — у .gp ні ліги, ні ghost`); }
      else if (predicted === actual) stats[predicted + 'Ok']++;
      else { stats[predicted + 'Wrong']++; console.log(`  такт ${i + 1} ${n.string}:(${n.fret}) — правило: ${predicted}, у .gp: ${actual} (попередня на струні: ${prev ?? '—'})`); }
    }
  }
  for (const n of ev) lastOnString.set(n.string, n.fret);
}));
console.log(' ', stats);
