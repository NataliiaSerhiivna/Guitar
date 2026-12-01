// Розбирає PDF повним парсером (src/adapters/pdf-tab-parser.js) і друкує зведення, попередження та перші такти.
// Запуск: node tools/parse-pdf.mjs <файл.pdf> [скільки тактів показати]
import { readFile } from 'node:fs/promises';
import { createPdfTabParser } from '../src/adapters/pdf-tab-parser.js';
import { createAjvTabValidator } from '../src/adapters/ajv-tab-validator.js';

const [file, show = '4'] = process.argv.slice(2);
const result = await createPdfTabParser().parse(new Uint8Array(await readFile(file)));
if (result.kind !== 'tab') {
  console.log(result.kind, result.message);
  process.exit(0);
}
const { tab, warnings } = result;
const notes = tab.bars.flatMap((b) => b.events.flatMap((e) => e.notes));
const v = createAjvTabValidator().validate({ ...tab, id: 'x', sourceHash: '0'.repeat(64) });
console.log(`тактів ${tab.bars.length}, нот ${notes.length}, темп ${tab.tempo ?? '—'}, стрій ${tab.tuning.join(' ')}; валідатор: ${v.ok ? 'ok' : v.errors.length + ' помилок'}`);
if (!v.ok) v.errors.slice(0, 5).forEach((e) => console.log('  ✗', e.path, e.message));
warnings.forEach((w) => console.log('  !', w.code, w.message));
const fmt = (n) => `${n.string}:${n.fret ?? 'X'}${n.harmonicFret ? '<' + n.harmonicFret + '>' : ''}${n.techniques.length ? '[' + n.techniques.join(',') + ']' : ''}`;
tab.bars.slice(0, Number(show)).forEach((b) => console.log(`такт ${b.index}: ${b.events.map((e) => e.notes.map(fmt).join('+')).join('  ')}`));
