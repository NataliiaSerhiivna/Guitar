// PdfTabParser (M2) на справжніх PDF. Чужі PDF лежать у test/fixtures/private/pdf/ і в git не потрапляють
// (plan.md, «Примітка про авторські права»), тож без них ці тести пропускаються (як у CI).
// Публічно тут перевіряється лише нечитабельний файл; розкладку в CI покриває tab-layout.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createPdfTabParser } from '../../src/adapters/pdf-tab-parser.js';
import { createAjvTabValidator } from '../../src/adapters/ajv-tab-validator.js';
import { readGpBars, tabBars, compareWithReference } from '../../tools/lib/gp-metrics.mjs';
import { printedNotesOf } from '../../tools/lib/printed-notes.mjs';

const PDF_DIR = new URL('../fixtures/private/pdf/', import.meta.url);
const NO_PDF = !existsSync(PDF_DIR) && 'немає приватних PDF у test/fixtures/private/pdf/';

const parser = createPdfTabParser();
const validator = createAjvTabValidator();

/** @param {string} name */
const bytesOf = (name) => new Uint8Array(readFileSync(new URL(name, PDF_DIR)));

/** @param {string} name */
async function parsedTab(name) {
  const result = await parser.parse(bytesOf(name));
  assert.equal(result.kind, 'tab', `${name}: ${result.kind}`);
  return /** @type {Extract<typeof result, { kind: 'tab' }>} */ (result);
}

/**
 * Такт без залежності від порядку нот у події (у ручних фікстурах ноти записано в довільному порядку).
 * @param {{ index: number, events: { index: number, notes: { string: number }[] }[] }} bar
 */
const normalized = (bar) => ({
  ...bar,
  events: bar.events.map((e) => ({ ...e, notes: [...e.notes].sort((a, b) => a.string - b.string) })),
});

test('нечитабельний файл — unreadable, без винятку', async () => {
  const result = await parser.parse(new TextEncoder().encode('це не PDF'));
  assert.equal(result.kind, 'unreadable');
});

test('еталон 1: такти 1–4 «Мовчати» збігаються з ручною фікстурою разом із флажолетом <24>', { skip: NO_PDF }, async () => {
  const fixture = JSON.parse(readFileSync(new URL('../fixtures/private/movchaty-bars-1-4.json', import.meta.url), 'utf8'));
  const { tab } = await parsedTab('Мовчати.pdf');
  assert.deepEqual(tab.bars.slice(0, 4).map(normalized), fixture.bars.map(normalized));
  assert.equal(tab.tempo, fixture.tempo);
  assert.deepEqual(tab.tuning, fixture.tuning);
});

test('еталон 1б: такти 1–4 The Last of Us збігаються з публічною фікстурою', { skip: NO_PDF }, async () => {
  const fixture = JSON.parse(readFileSync(new URL('../fixtures/tabs/the-last-of-us-bars-1-4.json', import.meta.url), 'utf8'));
  const { tab } = await parsedTab('The-Last-of-Us-Гитарист-ТВ.pdf');
  assert.deepEqual(tab.bars.slice(0, 4).map(normalized), fixture.bars.map(normalized));
});

test('еталон 2: «Гарно так» проти .gp — межі 24/24, струна і лад ≥ 95 % надрукованих нот', { skip: NO_PDF }, async () => {
  const { tab } = await parsedTab('Гарно так.pdf');
  const printed = await printedNotesOf(bytesOf('Гарно так.pdf'));
  const m = compareWithReference(readGpBars(bytesOf('Гарно так.gp')), tabBars(tab), printed.count);
  assert.equal(m.bounds.ok, m.bounds.total);
  assert.equal(m.notesAll.extra, 0, 'зайвих нот немає');
  assert.ok(m.notesPrinted.ok / m.notesPrinted.total >= 0.95, JSON.stringify(m.notesPrinted));
  assert.ok(m.techniques.hits / m.techniques.expected >= 0.9, `повнота прийомів ${JSON.stringify(m.techniques)}`);
  assert.ok(m.techniques.hits / m.techniques.found >= 0.9, `точність прийомів ${JSON.stringify(m.techniques)}`);
});

test('капо з позначки «Capo fret n»: Adam — 1, Силуети — 3, The Last of Us — без капо', { skip: NO_PDF }, async () => {
  assert.equal((await parsedTab('Adam - Повільно.pdf')).tab.capo, 1);
  assert.equal((await parsedTab('SadSvit - Силуети.pdf')).tab.capo, 3);
  assert.equal('capo' in (await parsedTab('The-Last-of-Us-Гитарист-ТВ.pdf')).tab, false);
});

test('штучні флажолети вище грифа («Добрий вечір», такт 11): <25>, <24>, <26> біля ладів 1, 0, 2', { skip: NO_PDF }, async () => {
  const { tab } = await parsedTab('Добрий вечір тобі, пане господарю.pdf');
  const harmonics = tab.bars[10].events.flatMap((e) => e.notes).filter((n) => n.harmonicFret !== undefined);
  assert.deepEqual(harmonics.map((n) => [n.fret, n.harmonicFret]), [[1, 25], [0, 24], [2, 26]]);
});

for (const name of NO_PDF ? [] : readdirSync(PDF_DIR).filter((f) => f.endsWith('.pdf'))) {
  test(`проходка: ${name} розбирається без падіння, таб проходить TabValidator, нот стільки, скільки надруковано`, async () => {
    const result = await parser.parse(bytesOf(name));
    if (name.startsWith('Пісня про рушник')) {
      assert.equal(result.kind, 'not-a-tab');
      return;
    }
    assert.equal(result.kind, 'tab');
    const { tab } = /** @type {Extract<typeof result, { kind: 'tab' }>} */ (result);
    const checked = validator.validate({ ...tab, id: name, sourceHash: '0'.repeat(64) });
    assert.equal(checked.ok, true, JSON.stringify(checked.ok ? null : checked.errors.slice(0, 3)));
    // Незалежна перевірка повноти: скільки нот надруковано на таб-станах (сирий текст, без правил парсера).
    const notes = tab.bars.flatMap((b) => b.events.flatMap((e) => e.notes)).length;
    assert.equal(notes, (await printedNotesOf(bytesOf(name))).count, 'кількість нот = кількість надрукованих');
  });
}

test('порожній файл — unreadable (MissingPDFException / InvalidPDFException pdfjs)', async () => {
  assert.equal((await parser.parse(new Uint8Array())).kind, 'unreadable');
});

test('помилка не через файл (конфігурація, код) прокидається, а не стає unreadable', async () => {
  const broken = createPdfTabParser({
    read: async () => {
      throw new Error('No "GlobalWorkerOptions.workerSrc" specified.');
    },
  });
  await assert.rejects(broken.parse(new Uint8Array([1])), /workerSrc/);
});

test('пошкоджений PDF від pdfjs (за name) — unreadable', async () => {
  const error = Object.assign(new Error('Invalid PDF structure.'), { name: 'InvalidPDFException' });
  const broken = createPdfTabParser({ read: async () => Promise.reject(error) });
  assert.equal((await broken.parse(new Uint8Array([1]))).kind, 'unreadable');
});

test('пошкоджений справжній PDF (обрізаний, зіпсований посередині) — unreadable, а не виняток', { skip: NO_PDF }, async () => {
  const full = bytesOf('Мовчати.pdf');
  const zeroed = full.slice();
  zeroed.fill(0, full.length >> 2, (full.length >> 2) * 3);
  for (const bytes of [full.slice(0, full.length >> 1), full.slice(0, full.length >> 2), zeroed]) {
    assert.equal((await parser.parse(bytes)).kind, 'unreadable');
  }
});
