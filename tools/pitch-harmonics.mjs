// Які флажолети, строї й капо трапляються в табах: таблиця для docs/research/pitch.md і основа
// NATURAL_HARMONIC_SEMITONES (src/domain/pitch.js, ADR-0021). Повний парсер, без валідатора.
// Запуск: node tools/pitch-harmonics.mjs <тека з PDF>
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createPdfTabParser } from '../src/adapters/pdf-tab-parser.js';
import { NATURAL_HARMONIC_SEMITONES } from '../src/domain/pitch.js';

const [dir] = process.argv.slice(2);
if (!dir) {
  console.error('Використання: node tools/pitch-harmonics.mjs <тека з PDF>');
  process.exit(2);
}
const parser = createPdfTabParser();
/** @type {Map<number, number>} */
const naturalTotal = new Map();

console.log('| Файл | Стрій (1→6) | Капо | Натуральні `<n>` | Штучні `fret <n>` |');
console.log('|---|---|---|---|---|');
for (const file of (await readdir(dir)).filter((f) => f.toLowerCase().endsWith('.pdf')).sort()) {
  const result = await parser.parse(new Uint8Array(await readFile(join(dir, file))));
  if (result.kind !== 'tab') {
    console.log(`| ${file} | — (${result.kind}) | | | |`);
    continue;
  }
  /** @type {Record<string, number>} */
  const natural = {};
  /** @type {Record<string, number>} */
  const artificial = {};
  for (const bar of result.tab.bars) {
    for (const event of bar.events) {
      for (const note of event.notes) {
        if (note.techniques.includes('artificial-harmonic')) {
          const key = `${note.fret} <${note.harmonicFret}>`;
          artificial[key] = (artificial[key] ?? 0) + 1;
        } else if (note.techniques.includes('harmonic') && note.fret !== undefined) {
          natural[`<${note.fret}>`] = (natural[`<${note.fret}>`] ?? 0) + 1;
          naturalTotal.set(note.fret, (naturalTotal.get(note.fret) ?? 0) + 1);
        }
      }
    }
  }
  const list = (/** @type {Record<string, number>} */ counts) => Object.entries(counts).map(([k, n]) => `${k} × ${n}`).join(', ') || '—';
  console.log(`| ${file} | ${result.tab.tuning.join(' ')} | ${result.tab.capo ?? '—'} | ${list(natural)} | ${list(artificial)} |`);
}

console.log('');
console.log('| Лад натурального флажолета | Нот у табах | У таблиці NATURAL_HARMONIC_SEMITONES |');
console.log('|---|---|---|');
for (const [fret, count] of [...naturalTotal].sort((a, b) => a[0] - b[0])) {
  const offset = NATURAL_HARMONIC_SEMITONES[fret];
  console.log(`| ${fret} | ${count} | ${offset === undefined ? '**немає**' : `+${offset} півтонів`} |`);
}
if ([...naturalTotal.keys()].some((fret) => NATURAL_HARMONIC_SEMITONES[fret] === undefined)) process.exitCode = 1;
