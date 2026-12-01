// Діагностика метрик 1–2: по кожному такту — ноти й події в .gp і PDF, продовження ліг, перевірка зсуву.
import * as alphaTab from '@coderline/alphatab';
import { readFile } from 'node:fs/promises';
import { analyzeFile } from './bars.mjs';
const [pdfFile, gpFile] = process.argv.slice(2);
const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(await readFile(gpFile)), new alphaTab.Settings());
const staff = score.tracks[0].staves[0];
const S = staff.tuning.length;
console.log('masterBars:', score.masterBars.length, 'репризи:', score.masterBars.filter((m) => m.isRepeatStart || m.repeatCount > 0 || m.alternateEndings).map((m) => `${m.index + 1}${m.isRepeatStart ? '|:' : ''}${m.repeatCount ? ':|x' + m.repeatCount : ''}${m.alternateEndings ? ' вольта' + m.alternateEndings : ''}`).join(' ') || 'немає');
const gp = staff.bars.map((bar) => {
  const byStart = new Map();
  for (const v of bar.voices) for (const b of v.beats) if (b.notes.length) {
    const l = byStart.get(b.displayStart) ?? []; l.push(...b.notes.map((n) => ({ s: S + 1 - n.string, f: n.isDead ? 'X' : n.fret, tie: n.isTieDestination }))); byStart.set(b.displayStart, l);
  }
  return [...byStart.entries()].sort((a, b) => a[0] - b[0]).map(([, ns]) => ns);
});
const pdf = (await analyzeFile(pdfFile)).bars.map((b) => b.events);
const key = (ev) => ev.map((n) => n.s ?? n.string).sort().join(',');
console.log('такт | нот gp/pdf | подій gp/pdf | лігових gp (з них цілих подій лише з ліг) | (X) у PDF | збіг нот | зсув±1 краще?');
for (let i = 0; i < gp.length; i++) {
  const g = gp[i], p = pdf[i] ?? [];
  const gn = g.flat().length, pn = p.flat().length;
  const ties = g.flat().filter((n) => n.tie).length, tieOnly = g.filter((ev) => ev.every((n) => n.tie)).length;
  const px = p.flat().filter((n) => n.str === '(X)').length;
  // зсув: чи схожий такт PDF i±1 на такт gp i більше, ніж такт i
  const sim = (a, b) => { const A = (a ?? []).map(key), B = (b ?? []).map(key); return A.filter((k, j) => B[j] === k).length; };
  const shift = [-1, 1].filter((d) => sim(g, pdf[i + d]) > sim(g, p)).join(',') || '—';
  console.log(`${String(i + 1).padStart(4)} | ${gn}/${pn} | ${g.length}/${p.length} | ${ties} (${tieOnly}) | ${px} | ${gn === pn ? 'так' : 'ні'} | ${shift}`);
}
