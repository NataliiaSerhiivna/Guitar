// Групування помилок і попереджень для екрана перевірки (plan.md, «Знахідки» M1 і M2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EXAMPLES_PER_GROUP, groupErrors, groupWarnings } from '../../src/app/issues.js';

test('систематична помилка в кожній ноті — одна група з повною кількістю', () => {
  const errors = Array.from({ length: 1000 }, (_, i) => ({
    path: `/bars/${Math.floor(i / 10)}/events/${i % 10}/notes/0/string`,
    message: 'має бути >= 1',
  }));
  const groups = groupErrors(errors);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].count, 1000);
  assert.equal(groups[0].examples.length, EXAMPLES_PER_GROUP);
  assert.equal(groups[0].label, '/bars/*/events/*/notes/*/string: має бути >= 1');
  assert.equal(groups[0].examples[0], '/bars/0/events/0/notes/0/string: має бути >= 1');
});

test('різні поля або правила — різні групи, у порядку першої появи', () => {
  const groups = groupErrors([
    { path: '/bars/0/events/0/notes/0/fret', message: 'має бути <= 24' },
    { path: '/tuning', message: 'має містити щонайменше 6 елем.' },
    { path: '/bars/3/events/1/notes/2/fret', message: 'має бути <= 24' },
    { path: '/bars/3/events/1/notes/2/string', message: 'має бути <= 6' },
  ]);
  assert.deepEqual(groups.map((g) => g.count), [2, 1, 1]);
});

test('повідомлення інваріантів з різними числами групуються', () => {
  const groups = groupErrors([
    { path: '/bars/2/index', message: 'номер такту 2 має бути більшим за попередній (2)' },
    { path: '/bars/7/index', message: 'номер такту 5 має бути більшим за попередній (9)' },
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].count, 2);
});

test('попередження групуються за кодом; невідомий код — назва з першого повідомлення', () => {
  const groups = groupWarnings([
    { code: 'bar-number-mismatch', bar: 3, message: 'Такт 3 за рисками, а надруковано номер 7.' },
    { code: 'tuning-unknown', message: 'Стрій не вказано, прийнято стандартний.' },
    { code: 'bar-number-mismatch', bar: 9, message: 'Такт 9 за рисками, а надруковано номер 12.' },
    { code: 'new-code', message: 'Щось нове.' },
  ]);
  assert.deepEqual(groups.map((g) => [g.key, g.count]), [['bar-number-mismatch', 2], ['tuning-unknown', 1], ['new-code', 1]]);
  assert.equal(groups[0].label, 'Нумерація тактів за рисками не збігається з надрукованою');
  assert.equal(groups[2].label, 'Щось нове.');
});

test('порожній вхід — порожній список', () => {
  assert.deepEqual(groupErrors([]), []);
  assert.deepEqual(groupWarnings([]), []);
});

test('підпис групи зберігає межі й формати з повідомлення (без «#»)', () => {
  const [group] = groupErrors([
    { path: '/tuning/0', message: 'не відповідає формату ^[A-G][#b]?[0-9]$' },
    { path: '/tuning/3', message: 'не відповідає формату ^[A-G][#b]?[0-9]$' },
  ]);
  assert.equal(group.count, 2);
  assert.equal(group.label, '/tuning/*: не відповідає формату ^[A-G][#b]?[0-9]$');
});
