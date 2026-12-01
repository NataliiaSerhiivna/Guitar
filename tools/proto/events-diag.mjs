// Діагностика метрики 2: які події не збіглися і чому (продовження ліг, (X), справжнє групування).
import * as alphaTab from '@coderline/alphatab';
import { readFile } from 'node:fs/promises';
import { analyzeFile } from './bars.mjs';
const [pdfFile, gpFile] = process.argv.slice(2);
const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(await readFile(gpFile)), new alphaTab.Settings());
const staff = score.tracks[0].staves[0]; const S = staff.tuning.length;
const gp = staff.bars.map((bar) => { const m = new Map();
  for (const v of bar.voices) for (const b of v.beats) if (b.notes.length) { const l = m.get(b.displayStart) ?? []; l.push(...b.notes.map((n) => ({ s: S + 1 - n.string, f: n.isDead ? 'X' : n.fret, tie: n.isTieDestination }))); m.set(b.displayStart, l); }
  return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([, ns]) => ns); });
const r = await analyzeFile(pdfFile);
const pdf = r.bars.map((b) => b.events.map((ev) => ev.map((n) => ({ s: n.string, f: n.str, x: n.cx }))));
const fmt = (ev) => (ev ?? []).map((n) => `${n.s}:${n.f}${n.tie ? 'T' : ''}`).join('+') || '—';
const set = (ev) => (ev ?? []).map((n) => n.s).sort().join(',');
let ok = 0, tot = 0, ok2 = 0, tot2 = 0;
for (let i = 0; i < gp.length; i++) {
  const g = gp[i], p = pdf[i] ?? [];
  tot += Math.max(g.length, p.length);
  for (let k = 0; k < Math.min(g.length, p.length); k++) if (set(g[k]) === set(p[k])) ok++;
  // варіант без продовжень ліг: прибрати лігові ноти, події лише з ліг зникають
  const g2 = g.map((ev) => ev.filter((n) => !n.tie)).filter((ev) => ev.length);
  tot2 += Math.max(g2.length, p.length);
  const bad = [];
  for (let k = 0; k < Math.max(g2.length, p.length); k++) {
    if (set(g2[k]) === set(p[k])) ok2++; else bad.push(`#${k}: gp ${fmt(g2[k])} / pdf ${fmt(p[k])}`);
  }
  if (bad.length) console.log(`такт ${i + 1} (без ліг): ${bad.join('; ')}`);
}
console.log(`офіційно ${ok}/${tot}; без продовжень ліг ${ok2}/${tot2}`);
