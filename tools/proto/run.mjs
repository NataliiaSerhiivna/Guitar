import { analyzeFile } from './bars.mjs';
import { readFile } from 'node:fs/promises';
const [file, truthFile, show = '4'] = process.argv.slice(2);
const r = await analyzeFile(file);
console.log(`сторінок ${r.numPages}; таб-станів ${r.pages.map((p) => p.length).join('+')}; тактів ${r.bars.length}; нот ${r.allNotes}, поза тактами ${r.orphanNotes}`);
console.log('номерів тактів у тексті:', r.bars.filter((b) => b.label !== null).length, '| розбіжностей:', r.issues.length);
r.issues.slice(0, 5).forEach((i) => console.log('  !', i));
const fmt = (ev) => ev.map((n) => `${n.string}:${n.str}`).join('+');
r.bars.slice(0, +show).forEach((b) => console.log(`такт ${b.counter} (текст: ${b.label ?? '—'}) p${b.page} x=${b.x.map((v) => v.toFixed(0)).join('–')}  ${b.events.map(fmt).join('  ')}`));
if (truthFile) {
  const truth = JSON.parse(await readFile(truthFile, 'utf8'));
  let ok = 0, total = 0, evOk = 0, evTotal = 0;
  for (const tb of truth.bars) {
    const pb = r.bars.find((b) => b.counter === tb.index);
    const pe = pb ? pb.events.map((ev) => ev.map((n) => `${n.string}:${n.str.replace(/\D/g, '')}`).sort().join('+')) : [];
    tb.events.forEach((ev, i) => {
      const te = ev.notes.map((n) => `${n.string}:${n.fret ?? ''}`).sort().join('+');
      evTotal++; if (pe[i] === te) evOk++; else console.log(`  розбіжність такт ${tb.index} подія ${i}: очікую ${te}, маю ${pe[i] ?? '—'}`);
    });
    if (pe.length !== tb.events.length) console.log(`  такт ${tb.index}: подій очікую ${tb.events.length}, маю ${pe.length}`);
    total++; if (pe.length === tb.events.length && tb.events.every((ev, i) => pe[i] === ev.notes.map((n) => `${n.string}:${n.fret ?? ''}`).sort().join('+'))) ok++;
  }
  console.log(`ЕТАЛОН: тактів збіглося ${ok}/${total}, подій ${evOk}/${evTotal}`);
}
