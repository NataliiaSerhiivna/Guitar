// AjvTabValidator (ADR-0012): правильний таб приймається, кривий відхиляється з повним списком помилок.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createAjvTabValidator } from '../../src/adapters/ajv-tab-validator.js';

/**
 * @param {URL} url
 * @returns {any}
 */
const readJson = (url) => JSON.parse(readFileSync(url, 'utf8'));

/** Публічна фікстура: такти 1–4 The Last of Us (Гитарист ТВ), описані вручну за PDF. */
const THE_LAST_OF_US = readJson(new URL('../fixtures/tabs/the-last-of-us-bars-1-4.json', import.meta.url));

/** Свіжа копія публічної фікстури, яку тест може псувати. */
const sample = () => structuredClone(THE_LAST_OF_US);

/** Приватна фікстура (не в git): такти 1–4 «Мовчати». Без файлу тести з нею пропускаються. */
const MOVCHATY_URL = new URL('../fixtures/private/movchaty-bars-1-4.json', import.meta.url);
const NO_PRIVATE = !existsSync(MOVCHATY_URL) && 'немає приватної фікстури test/fixtures/private/movchaty-bars-1-4.json';

const validator = createAjvTabValidator();

/**
 * @param {unknown} raw
 * @returns {{ path: string, message: string }[]}
 */
function errorsOf(raw) {
  const result = validator.validate(raw);
  assert.equal(result.ok, false, 'очікувалась відмова');
  if (result.ok) throw new Error('недосяжно');
  return result.errors;
}

test('такти 1–4 The Last of Us приймаються і повертаються без змін', () => {
  const raw = sample();
  const result = validator.validate(raw);
  assert.equal(result.ok, true, JSON.stringify(result));
  if (!result.ok) return;
  assert.deepEqual(result.tab, raw);
  assert.deepEqual(raw, THE_LAST_OF_US, 'валідатор не змінює вхід');
  assert.deepEqual(result.tab.bars.map((b) => b.index), [1, 2, 3, 4]);
  assert.equal(result.tab.bars.flatMap((b) => b.events).length, 48);
});

test('такти 1–4 «Мовчати» (приватна фікстура) приймаються', { skip: NO_PRIVATE }, () => {
  const result = validator.validate(readJson(MOVCHATY_URL));
  assert.equal(result.ok, true, JSON.stringify(result));
  if (!result.ok) return;
  assert.equal(result.tab.bars[0].events[0].notes[1].harmonicFret, 24, 'AH <24> на першій ноті');
  assert.equal(result.tab.bars.flatMap((b) => b.events).length, 26);
});

test('штучний флажолет з ладом торкання приймається', () => {
  const raw = sample();
  raw.bars[0].events[0].notes[0] = { string: 1, fret: 0, harmonicFret: 24, techniques: ['artificial-harmonic'] };
  assert.equal(validator.validate(raw).ok, true);
});

test('лад торкання штучного флажолета вище грифа (<26> у «Добрий вечір») і капо приймаються', () => {
  const raw = sample();
  raw.capo = 3;
  raw.bars[0].events[0].notes[0] = { string: 1, fret: 2, harmonicFret: 26, techniques: ['artificial-harmonic'] };
  assert.equal(validator.validate(raw).ok, true);
});

test('необов’язкові tempo і timeSignature можна пропустити', () => {
  const raw = sample();
  delete raw.tempo;
  delete raw.timeSignature;
  assert.equal(validator.validate(raw).ok, true);
});

test('перевірений таб — копія: зміни входу після validate його не зачіпають', () => {
  const raw = sample();
  const result = validator.validate(raw);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  raw.bars[0].events[1].notes[0].fret = 30;
  assert.equal(result.tab.bars[0].events[1].notes[0].fret, 0);
});

test('заглушена нота (X) може не мати ладу', () => {
  const raw = sample();
  raw.bars[1].events[3].notes[0] = { string: 5, techniques: ['mute'] };
  assert.equal(validator.validate(raw).ok, true);
});

test('такт без подій (пауза) дозволений', () => {
  const raw = sample();
  raw.bars[3].events = [];
  assert.equal(validator.validate(raw).ok, true);
});

test('кривий таб відхиляється з усіма помилками разом, кожна зі шляхом', () => {
  const raw = sample();
  delete raw.sourceHash;
  raw.extra = true;
  raw.bars[0].events[2].notes[0].fret = 25;
  raw.bars[1].events[0].notes[0].string = 7;
  raw.bars[2].events[1].notes[0].techniques = ['tapping'];
  raw.bars[3].events[0].notes = [];
  const before = structuredClone(raw);

  const errors = errorsOf(raw);

  assert.deepEqual(
    errors.map((e) => e.path).sort(),
    [
      '/bars/0/events/2/notes/0/fret',
      '/bars/1/events/0/notes/0/string',
      '/bars/2/events/1/notes/0/techniques/0',
      '/bars/3/events/0/notes',
      '/extra',
      '/sourceHash',
    ],
  );
  assert.ok(errors.every((e) => typeof e.message === 'string' && e.message.length > 0));
  assert.deepEqual(raw, before, 'валідатор не змінює вхід і при помилках');
});

/**
 * Кожне правило схеми окремо: як зіпсувати таб → де має бути помилка і що в повідомленні.
 * @type {{ name: string, spoil: (t: any) => void, path: string, message: RegExp }[]}
 */
const CASES = [
  { name: 'немає id', spoil: (t) => delete t.id, path: '/id', message: /обов'язкове/ },
  { name: 'порожній id', spoil: (t) => (t.id = ''), path: '/id', message: /щонайменше 1/ },
  { name: 'інша версія схеми', spoil: (t) => (t.schemaVersion = 2), path: '/schemaVersion', message: /дорівнювати 1/ },
  { name: 'sourceHash не SHA-256', spoil: (t) => (t.sourceHash = 'abc'), path: '/sourceHash', message: /формату/ },
  { name: '5 струн у строї', spoil: (t) => t.tuning.pop(), path: '/tuning', message: /щонайменше 6/ },
  { name: 'нота строю не за форматом', spoil: (t) => (t.tuning[0] = 'H2'), path: '/tuning/0', message: /формату/ },
  { name: 'нульовий темп', spoil: (t) => (t.tempo = 0), path: '/tempo', message: /> 0/ },
  { name: 'розмір 4/3', spoil: (t) => (t.timeSignature = [4, 3]), path: '/timeSignature/1', message: /одним із/ },
  { name: 'немає тактів', spoil: (t) => (t.bars = []), path: '/bars', message: /щонайменше 1/ },
  { name: 'такт номер 0', spoil: (t) => (t.bars[0].index = 0), path: '/bars/0/index', message: />= 1/ },
  { name: 'подія з від’ємним індексом', spoil: (t) => (t.bars[0].events[0].index = -1), path: '/bars/0/events/0/index', message: />= 0/ },
  { name: 'лад рядком', spoil: (t) => (t.bars[0].events[1].notes[0].fret = '9'), path: '/bars/0/events/1/notes/0/fret', message: /ціле число/ },
  { name: 'дробовий лад', spoil: (t) => (t.bars[0].events[1].notes[0].fret = 9.5), path: '/bars/0/events/1/notes/0/fret', message: /ціле число/ },
  { name: 'струна 0', spoil: (t) => (t.bars[0].events[1].notes[0].string = 0), path: '/bars/0/events/1/notes/0/string', message: />= 1/ },
  { name: 'прийом двічі', spoil: (t) => (t.bars[0].events[0].notes[1].techniques = ['mute', 'mute']), path: '/bars/0/events/0/notes/1/techniques', message: /повторюються/ },
  { name: 'немає ладу в незаглушеної ноти', spoil: (t) => delete t.bars[0].events[1].notes[0].fret, path: '/bars/0/events/1/notes/0/fret', message: /обов'язкове/ },
  { name: 'немає ладу, прийом не mute', spoil: (t) => (t.bars[0].events[1].notes[0] = { string: 3, techniques: ['parenthesized'] }), path: '/bars/0/events/1/notes/0/fret', message: /обов'язкове/ },
  { name: 'лад торкання флажолета вище 24 + 24', spoil: (t) => (t.bars[0].events[0].notes[1].harmonicFret = 49), path: '/bars/0/events/0/notes/1/harmonicFret', message: /<= 48/ },
  { name: 'капо на 0 ладу', spoil: (t) => (t.capo = 0), path: '/capo', message: />= 1/ },
  { name: 'капо дробовим числом', spoil: (t) => (t.capo = 2.5), path: '/capo', message: /ціле число/ },
  { name: 'немає techniques', spoil: (t) => delete t.bars[0].events[1].notes[0].techniques, path: '/bars/0/events/1/notes/0/techniques', message: /обов'язкове/ },
  { name: '7 нот в одній події', spoil: (t) => (t.bars[0].events[1].notes = Array(7).fill({ string: 1, fret: 0, techniques: [] })), path: '/bars/0/events/1/notes', message: /щонайбільше 6/ },
  { name: 'невідоме поле з / в імені', spoil: (t) => (t['a/b~c'] = 1), path: '/a~1b~0c', message: /невідоме поле/ },
];

for (const { name, spoil, path, message } of CASES) {
  test(`відхиляється: ${name}`, () => {
    const raw = sample();
    spoil(raw);
    const errors = errorsOf(raw);
    assert.deepEqual(errors.map((e) => e.path), [path], JSON.stringify(errors));
    assert.match(errors[0].message, message);
  });
}

test('не об’єкт на вході — одна помилка на корені', () => {
  for (const raw of [null, 'таб', 42, [], undefined]) {
    const errors = errorsOf(raw);
    assert.deepEqual(errors, [{ path: '', message: "має бути: об'єкт" }], String(raw));
  }
});

/** Вигаданий таб з усіма прийомами (у тактах 1–4 The Last of Us прийомів немає). */
const SYNTHETIC = readJson(new URL('../fixtures/tabs/synthetic-techniques.json', import.meta.url));

test('вигаданий таб з усіма 8 прийомами, X без ладу і флажолетом приймається', () => {
  const result = validator.validate(structuredClone(SYNTHETIC));
  assert.equal(result.ok, true, JSON.stringify(result));
  const techniques = new Set(SYNTHETIC.bars.flatMap((/** @type {any} */ b) =>
    b.events.flatMap((/** @type {any} */ e) => e.notes.flatMap((/** @type {any} */ n) => n.techniques))));
  assert.equal(techniques.size, 8, 'фікстура покриває всі прийоми');
});

test('інваріанти (ADR-0013): таб за схемою правильний, але з повтором такту і двома нотами на струні — відмова', () => {
  const raw = sample();
  raw.bars[1].index = 1;
  raw.bars[0].events[0].notes.push({ string: 6, fret: 3, techniques: [] });
  assert.deepEqual(errorsOf(raw).map((e) => e.path), ['/bars/1/index', '/bars/0/events/0/notes/2/string']);
});

test('інваріанти перевіряються лише після схеми: при помилках схеми їх не видно (ADR-0013)', () => {
  const raw = sample();
  raw.bars[1].index = 1;
  delete raw.id;
  assert.deepEqual(errorsOf(raw).map((e) => e.path), ['/id']);
});
