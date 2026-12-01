// checkTabInvariants (ADR-0013): чиста доменна функція, тестується в Node без ajv.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkTabInvariants, TAB_INVARIANTS } from '../../src/domain/tab-invariants.js';

/**
 * @param {string} name файл у test/fixtures/tabs
 * @returns {any}
 */
const fixture = (name) =>
  JSON.parse(readFileSync(new URL(`../fixtures/tabs/${name}`, import.meta.url), 'utf8'));

/** Такти 1–4 The Last of Us: справжній таб, без прийомів. */
const THE_LAST_OF_US = fixture('the-last-of-us-bars-1-4.json');
/** Вигаданий таб: усі 8 прийомів, X без ладу, флажолет з ладом торкання, події з 3 нотами. */
const SYNTHETIC = fixture('synthetic-techniques.json');

const sample = () => structuredClone(SYNTHETIC);

/**
 * @param {number} string
 * @param {number} [fret]
 */
const note = (string, fret) => (fret === undefined ? { string, techniques: ['mute'] } : { string, fret, techniques: [] });

test('обидві публічні фікстури не мають порушень', () => {
  assert.deepEqual(checkTabInvariants(THE_LAST_OF_US), []);
  assert.deepEqual(checkTabInvariants(SYNTHETIC), []);
});

test('функція не змінює таб', () => {
  const tab = sample();
  tab.bars[1].index = 1;
  tab.bars[0].events[0].notes.push(note(6, 3));
  const before = structuredClone(tab);
  checkTabInvariants(tab);
  assert.deepEqual(tab, before);
});

test('таб з одного такту не має порушень порядку', () => {
  const tab = sample();
  tab.bars = [tab.bars[1]];
  assert.deepEqual(checkTabInvariants(tab), []);
});

test('пропуски в номерах тактів дозволені', () => {
  const tab = sample();
  tab.bars[1].index = 5;
  assert.deepEqual(checkTabInvariants(tab), []);
});

test('повтор номера такту — порушення на другому такті', () => {
  const tab = sample();
  tab.bars[1].index = 1;
  assert.deepEqual(checkTabInvariants(tab), [
    { path: '/bars/1/index', message: 'номер такту 1 має бути більшим за попередній (1)' },
  ]);
});

test('спадання номерів — порушення на кожному такті, що не більший за попередній', () => {
  const tab = sample();
  tab.bars.push({ index: 2, events: [] }, { index: 1, events: [] }, { index: 7, events: [] });
  assert.deepEqual(checkTabInvariants(tab).map((e) => e.path), ['/bars/2/index', '/bars/3/index']);
});

test('дві ноти на одній струні в події — порушення на другій', () => {
  const tab = sample();
  tab.bars[0].events[0].notes.push(note(4, 5));
  assert.deepEqual(checkTabInvariants(tab), [
    { path: '/bars/0/events/0/notes/3/string', message: 'струна 4 уже зайнята нотою 1 цієї події' },
  ]);
});

test('заглушена нота без ладу теж займає струну', () => {
  const tab = sample();
  tab.bars[1].events[3].notes.push(note(5, 3));
  assert.deepEqual(checkTabInvariants(tab).map((e) => e.path), ['/bars/1/events/3/notes/3/string']);
});

test('три ноти на одній струні — дві помилки, обидві посилаються на першу', () => {
  const tab = sample();
  tab.bars[0].events[2].notes.push(note(3, 9), note(3));
  assert.deepEqual(
    checkTabInvariants(tab).map((e) => e.message),
    ['струна 3 уже зайнята нотою 0 цієї події', 'струна 3 уже зайнята нотою 0 цієї події'],
  );
});

test('та сама струна в різних подіях — не порушення', () => {
  const tab = sample();
  tab.bars[0].events[3].notes = [note(3, 2)];
  assert.deepEqual(checkTabInvariants(tab), []);
});

test('усі порушення обох інваріантів повертаються разом', () => {
  const tab = sample();
  tab.bars[1].index = 1;
  tab.bars[0].events[0].notes.push(note(6, 3));
  tab.bars[1].events[0].notes.push(note(1, 5));
  assert.deepEqual(checkTabInvariants(tab).map((e) => e.path), [
    '/bars/1/index',
    '/bars/0/events/0/notes/3/string',
    '/bars/1/events/0/notes/2/string',
  ]);
});

test('інваріанти зібрані в список-таблицю (ADR-0013)', () => {
  assert.equal(TAB_INVARIANTS.length, 2);
  assert.ok(Object.isFrozen(TAB_INVARIANTS));
});
