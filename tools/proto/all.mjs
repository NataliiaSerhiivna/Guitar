import { analyzeFile } from './bars.mjs';
import { readdir } from 'node:fs/promises';
const dir = process.argv[2];
for (const f of (await readdir(dir)).filter((f) => f.endsWith('.pdf'))) {
  try {
    const r = await analyzeFile(`${dir}/${f}`);
    const labeled = r.bars.filter((b) => b.label !== null).length;
    const empty = r.bars.filter((b) => !b.events.length).length;
    console.log(`${f.slice(0, 40).padEnd(40)} стор ${r.numPages} стани ${String(r.pages.map((p) => p.length).join('+')).padEnd(8)} тактів ${String(r.bars.length).padStart(3)} з номером ${String(labeled).padStart(3)} розбіж ${String(r.issues.length).padStart(2)} порожніх ${String(empty).padStart(2)} нот ${String(r.allNotes).padStart(4)}`);
    r.issues.slice(0, 3).forEach((i) => console.log('     !', i));
  } catch (e) { console.log(f, 'ПОМИЛКА', e.message); }
}
