// Розкладка такту для <tab-view> (ADR-0023) і виділення тактів — чисті функції, без браузера.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { barDescription, GEOMETRY, layoutBar, noteLabel, selectBars, stringY, TECHNIQUE_MARKS } from '../../src/ui/tab-view-layout.js';

/** @param {Partial<import('../../src/domain/tab-schema.js').Note>} fields */
const note = (fields) => ({ string: 1, fret: 0, techniques: [], ...fields });

const LAST_OF_US = JSON.parse(readFileSync(new URL('../fixtures/tabs/the-last-of-us-bars-1-4.json', import.meta.url), 'utf8'));

test('noteLabel: лад, X для заглушеної (з ладом і без), флажолети, дужки', () => {
  assert.equal(noteLabel(note({ fret: 12 })), '12');
  assert.equal(noteLabel(note({ fret: undefined, techniques: ['mute'] })), 'X');
  assert.equal(noteLabel(note({ fret: 3, techniques: ['mute'] })), 'X');
  assert.equal(noteLabel(note({ fret: 7, techniques: ['harmonic'] })), '<7>');
  assert.equal(noteLabel(note({ fret: 2, harmonicFret: 14, techniques: ['artificial-harmonic'] })), '2<14>');
  assert.equal(noteLabel(note({ fret: 2, techniques: ['parenthesized'] })), '(2)');
  assert.equal(noteLabel(note({ fret: undefined, techniques: ['mute', 'parenthesized'] })), '(X)');
  // Дужки — навколо всього підпису, незалежно від порядку прийомів у моделі.
  assert.equal(noteLabel(note({ fret: 12, techniques: ['parenthesized', 'harmonic'] })), '(<12>)');
});

test('layoutBar: такт 1 The Last of Us — 12 подій зліва направо, ноти на своїх струнах', () => {
  const bar = LAST_OF_US.bars[0];
  const layout = layoutBar(bar);
  assert.equal(layout.index, 1);
  assert.equal(layout.events.length, 12);
  const xs = layout.events.map((e) => e.x);
  assert.deepEqual(xs, [...xs].sort((a, b) => a - b));
  assert.ok(xs[0] > 0 && xs.at(-1) < layout.width);
  // Перша подія — акорд: 1-ша струна (лад 3) і 6-та (лад 0), 6-та нижче.
  assert.deepEqual(layout.events[0].notes.map((n) => [n.string, n.label]), [[1, '3'], [6, '0']]);
  assert.ok(layout.events[0].notes[1].y > layout.events[0].notes[0].y);
  assert.equal(layout.strings.length, 6);
  assert.ok(layout.height > stringY(6));
});

test('layoutBar: довгий підпис розширює лише свою колонку', () => {
  const short = layoutBar({ index: 1, events: [{ index: 0, notes: [note({ fret: 1 })] }, { index: 1, notes: [note({ fret: 1 })] }] });
  const long = layoutBar({
    index: 1,
    events: [{ index: 0, notes: [note({ fret: 2, harmonicFret: 26, techniques: ['artificial-harmonic', 'parenthesized'] })] }, { index: 1, notes: [note({ fret: 1 })] }],
  });
  assert.ok(long.width > short.width);
  // Колонка ширша за підпис: сусідні підписи не налазять один на одного.
  const gap = long.events[1].x - long.events[0].x;
  assert.ok(gap >= ('(2<26>)'.length * GEOMETRY.charWidth) / 2 + GEOMETRY.charWidth / 2);
});

test('layoutBar: позначки прийомів над подією без повторів, у сталому порядку', () => {
  const layout = layoutBar({
    index: 3,
    events: [{ index: 0, notes: [note({ string: 1, techniques: ['pull'] }), note({ string: 2, techniques: ['slide', 'pull'] })] }],
  });
  assert.deepEqual(layout.events[0].marks, [TECHNIQUE_MARKS.slide, TECHNIQUE_MARKS.pull]);
});

test('layoutBar: порожній такт (пауза) має ненульову ширину; 7 струн — 7 ліній', () => {
  assert.equal(layoutBar({ index: 9, events: [] }).width, GEOMETRY.emptyBar);
  assert.equal(layoutBar({ index: 9, events: [] }, 7).strings.length, 7);
});

test('selectBars: клік — один такт; Shift-клік — діапазон від опори в будь-який бік', () => {
  const one = selectBars(null, 5, false);
  assert.deepEqual(one, { anchor: 5, from: 5, to: 5 });
  assert.deepEqual(selectBars(one, 8, true), { anchor: 5, from: 5, to: 8 });
  assert.deepEqual(selectBars(selectBars(one, 8, true), 2, true), { anchor: 5, from: 2, to: 5 });
  assert.deepEqual(selectBars(one, 3, false), { anchor: 3, from: 3, to: 3 });
  // Без опори Shift-клік — як звичайний.
  assert.deepEqual(selectBars(null, 4, true), { anchor: 4, from: 4, to: 4 });
});

test('barDescription: лади для скрінрідера — події через кому, акорд через «+», прийоми', () => {
  const bar = { index: 1, events: [
    { index: 0, notes: [note({ string: 1, fret: 3 }), note({ string: 6, fret: 0 })] },
    { index: 1, notes: [note({ string: 2, fret: 7, techniques: ['slide'] })] },
  ] };
  assert.equal(barDescription(layoutBar(bar)), '3 на 1-й + 0 на 6-й, sl. 7 на 2-й');
  assert.equal(barDescription(layoutBar({ index: 2, events: [] })), 'пауза');
});
