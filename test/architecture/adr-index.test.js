// Таблиця рішень docs/adr/README.md не розходиться з файлами ADR: кожен ADR є в таблиці з тією самою назвою,
// статусом і посиланнями «Уточнює» / «Уточнено», а в таблиці немає рядків без файлу (фінальний огляд).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ADR = fileURLToPath(new URL('../../docs/adr/', import.meta.url));

/** @param {string | undefined} line рядок «Уточнює:» чи «Уточнено:» або нічого */
const adrRefs = (line) => [...new Set(line?.match(/ADR-\d{4}/g) ?? [])].sort().join(', ');

/** Очікуваний рядок таблиці з файлу ADR. @param {string} file */
function rowOf(file) {
  const text = readFileSync(join(ADR, file), 'utf8');
  const [, num, title] = /** @type {RegExpMatchArray} */ (text.match(/^# ADR-(\d{4}): (.+)$/m));
  const status = /** @type {RegExpMatchArray} */ (text.match(/\*\*Статус:\*\* ([^\n(]+)/))[1].trim();
  const refines = adrRefs(text.match(/\*\*Уточнює:\*\* ([^\n]+)/)?.[1]);
  const refinedBy = adrRefs(text.match(/\*\*Уточнено:\*\* ([^\n]+)/)?.[1]);
  return `| [${num}](${file}) | ${title.trim()} | ${status} | ${refines} | ${refinedBy} |`;
}

test('docs/adr/README.md: таблиця рішень відповідає файлам ADR', () => {
  const files = readdirSync(ADR).filter((f) => /^\d{4}-.+\.md$/.test(f) && !f.startsWith('0000'));
  const table = readFileSync(join(ADR, 'README.md'), 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.startsWith('| ['));
  assert.deepEqual(table, files.sort().map(rowOf));
});
