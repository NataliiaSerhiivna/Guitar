// Розкладка PDF у таб (src/adapters/pdf/tab-layout.js) на синтетичній геометрії: працює в CI без чужих PDF.
// Кожен тест відтворює випадок, що ламав прототип (docs/research/pdf-parser.md, «Що зламало першу версію»).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layoutTab, findStaves, findBarlines } from '../../src/adapters/pdf/tab-layout.js';
import { createAjvTabValidator } from '../../src/adapters/ajv-tab-validator.js';

/** @typedef {import('../../src/adapters/pdf/tab-layout.js').TextItem} TextItem */
/** @typedef {import('../../src/adapters/pdf/tab-layout.js').Box} Box */

const SPACING = 6.4;

/**
 * Таб-стан: 6 ліній від `top` вниз і риски на висоту стану, як малює Guitar Pro.
 * @param {{ top?: number, x0?: number, x1?: number, barlines?: number[] }} [o]
 */
function staff({ top = 600, x0 = 28, x1 = 566, barlines = [200, 380] } = {}) {
  const rows = Array.from({ length: 6 }, (_, k) => top - k * SPACING);
  /** @type {Box[]} */
  const boxes = rows.map((y) => ({ x0, x1, y0: y - 0.1, y1: y + 0.1 }));
  for (const x of [...barlines, x1 - 0.7]) boxes.push({ x0: x, x1: x + 0.68, y0: rows[5], y1: rows[0] });
  return { rows, boxes };
}

/**
 * Цифра на рядку струни: базова лінія тексту під лінією так, що центр (y + 0,35·h) — на лінії.
 * @param {number[]} rows
 * @param {number} string
 * @param {number} cx центр по x
 * @param {string} str
 * @param {number} [h]
 * @returns {TextItem}
 */
function note(rows, string, cx, str, h = 7) {
  const w = 3.9 * str.length;
  return { str, x: cx - w / 2, y: rows[string - 1] - h * 0.35, w, h };
}

/**
 * Текст над станом (номер такту, H, P, sl.) на висоті `above` кроків над верхньою лінією.
 * @param {number[]} rows
 * @param {number} x
 * @param {string} str
 * @param {number} above
 * @returns {TextItem}
 */
const label = (rows, x, str, above) => ({ str, x, y: rows[0] + above * SPACING, w: 4 * str.length, h: 6 });

/**
 * @param {Box[]} boxes
 * @param {TextItem[]} text
 */
const parse = (boxes, text) => layoutTab([{ boxes, text }]);

/** @param {ReturnType<typeof layoutTab>} result */
function tabOf(result) {
  assert.equal(result.kind, 'tab');
  return /** @type {Extract<typeof result, { kind: 'tab' }>} */ (result);
}

test('таб-стан: 6 рівних ліній; нотний стан з 5 ліній і кроком 4,25 — ні', () => {
  const { boxes } = staff();
  const notation = Array.from({ length: 5 }, (_, k) => ({ x0: 28, x1: 566, y0: 700 - k * 4.25, y1: 700 - k * 4.25 + 0.2 }));
  const found = findStaves([...boxes, ...notation]);
  assert.equal(found.length, 1);
  assert.equal(found[0].rows[0].toFixed(1), '600.0');
});

test('риска має збігатися з висотою стану: штиль через увесь стан — не межа такту (Мовчати)', () => {
  const { boxes } = staff({ barlines: [200] });
  const [st] = findStaves(boxes);
  const stem = { x0: 120, x1: 120, y0: st.rows[5] - 3, y1: st.rows[0] + 15 };
  const xs = findBarlines(st, [...boxes, stem]);
  assert.deepEqual(xs.map(Math.round), [28, 200, 566]);
});

test('подвійна риска (знак репризи) — одна межа', () => {
  const { boxes } = staff({ barlines: [200, 203] });
  const [st] = findStaves(boxes);
  assert.equal(findBarlines(st, boxes).length, 3);
});

test('такти за рисками, події за x, струна за y', () => {
  const { rows, boxes } = staff();
  const text = [note(rows, 1, 60, '0'), note(rows, 4, 60, '7'), note(rows, 3, 80, '9'), note(rows, 2, 260, '10')];
  const { tab } = tabOf(parse(boxes, text));
  assert.deepEqual(tab.bars.map((b) => b.index), [1, 2, 3]);
  assert.deepEqual(tab.bars[0].events, [
    { index: 0, notes: [{ string: 1, fret: 0, techniques: [] }, { string: 4, fret: 7, techniques: [] }] },
    { index: 1, notes: [{ string: 3, fret: 9, techniques: [] }] },
  ]);
  assert.deepEqual(tab.bars[1].events[0].notes, [{ string: 2, fret: 10, techniques: [] }]);
  assert.deepEqual(tab.bars[2].events, [], 'порожній такт — пауза');
});

test('сітки акордів (6 рівних ліній без цифр ладів) — не таб-стан (Їжачок, 30 прийомів)', () => {
  const { boxes } = staff({ top: 740, x0: 175, x1: 417, barlines: [186, 230, 274] });
  assert.equal(parse(boxes, [{ str: 'Em', x: 179, y: 745, w: 10, h: 10 }]).kind, 'not-a-tab');
});

test('файл без таб-станів — not-a-tab (Пісня про рушник)', () => {
  assert.equal(layoutTab([{ boxes: [], text: [{ str: 'Am', x: 50, y: 700, w: 10, h: 8 }] }]).kind, 'not-a-tab');
});

test('токени нот: X, (n), (X), <n> окремо — натуральний флажолет, <n> біля цифри — лад торкання', () => {
  const { rows, boxes } = staff();
  const zero = note(rows, 1, 60, '0');
  const touch = { str: '<24>', x: zero.x + zero.w + 1, y: rows[0] - 1.75, w: 11, h: 5 };
  const text = [zero, touch, note(rows, 5, 90, 'X'), note(rows, 2, 110, '(8)'), note(rows, 4, 130, '(X)'), note(rows, 1, 150, '<12>')];
  const notes = tabOf(parse(boxes, text)).tab.bars[0].events.map((e) => e.notes[0]);
  assert.deepEqual(notes, [
    { string: 1, fret: 0, harmonicFret: 24, techniques: ['artificial-harmonic'] },
    { string: 5, techniques: ['mute'] },
    { string: 2, fret: 8, techniques: ['parenthesized'] },
    { string: 4, techniques: ['mute', 'parenthesized'] },
    { string: 1, fret: 12, techniques: ['harmonic'] },
  ]);
});

test('H, P, sl. над станом — у ноту, куди приходять, на тій самій струні; ½ — у ноту ліворуч', () => {
  const { rows, boxes } = staff();
  const text = [
    // H над серединою дуги 1:3 → 1:5 (67), хоча найближча нота праворуч — 4:5 на іншій струні.
    note(rows, 1, 60, '3'), note(rows, 4, 60, '2'), label(rows, 65, 'H', 1.9),
    note(rows, 4, 68, '5'), note(rows, 1, 74, '5'), label(rows, 78, 'P', 1.9), note(rows, 1, 86, '3'),
    note(rows, 2, 100, '1'), label(rows, 108, 'sl.', 0.8), note(rows, 2, 120, '3'),
    note(rows, 3, 150, '7'), label(rows, 152, '½', 2.5),
  ];
  const events = tabOf(parse(boxes, text)).tab.bars[0].events.map((e) => e.notes);
  assert.deepEqual(events[1], [{ string: 4, fret: 5, techniques: [] }]);
  assert.deepEqual(events[2], [{ string: 1, fret: 5, techniques: ['hammer'] }], 'H — у 5 на 1-й струні, а не в найближчу ноту 4-ї');
  assert.deepEqual(events[3], [{ string: 1, fret: 3, techniques: ['pull'] }]);
  assert.deepEqual(events[5], [{ string: 2, fret: 3, techniques: ['slide'] }]);
  assert.deepEqual(events[6], [{ string: 3, fret: 7, techniques: ['bend'] }]);
});

test('позначка, що належить іншому стану (далеко над станом), ігнорується', () => {
  const { rows, boxes } = staff();
  const text = [note(rows, 2, 100, '1'), label(rows, 108, 'sl.', 9), note(rows, 2, 120, '3')];
  const notes = tabOf(parse(boxes, text)).tab.bars[0].events.flatMap((e) => e.notes);
  assert.ok(notes.every((n) => n.techniques.length === 0));
});

test('номери тактів: збігаються з рисками — без попереджень; тріолі «3» над нотами — не номери (The Last of Us)', () => {
  const { rows, boxes } = staff();
  const text = [
    note(rows, 1, 60, '0'), note(rows, 1, 250, '0'), note(rows, 1, 420, '0'),
    label(rows, 45, '1', 12), label(rows, 198, '2', 12), label(rows, 378, '3', 12),
    label(rows, 70, '3', 12.05), label(rows, 260, '3', 14), label(rows, 430, '3', 14),
  ];
  assert.deepEqual(tabOf(parse(boxes, text)).warnings.filter((w) => w.code === 'bar-number-mismatch'), []);
});

test('надрукований номер не збігся з лічильником — попередження, а Bar.index лишається лічильником', () => {
  const { rows, boxes } = staff();
  const text = [note(rows, 1, 60, '0'), note(rows, 1, 250, '0'), label(rows, 45, '1', 12), label(rows, 198, '7', 12)];
  const { tab, warnings } = tabOf(parse(boxes, text));
  assert.deepEqual(tab.bars.map((b) => b.index), [1, 2, 3]);
  assert.deepEqual(warnings.filter((w) => w.code === 'bar-number-mismatch'), [{ code: 'bar-number-mismatch', bar: 2, message: 'Такт 2 за рисками, а надруковано номер 7.' }]);
});

test('такти нумеруються наскрізно через стани й сторінки (номерів може не бути взагалі)', () => {
  const a = staff({ top: 600 });
  const b = staff({ top: 450 });
  const page1 = { boxes: [...a.boxes, ...b.boxes], text: [note(a.rows, 1, 60, '1'), note(b.rows, 1, 60, '2')] };
  const c = staff({ top: 600, barlines: [] });
  const page2 = { boxes: c.boxes, text: [note(c.rows, 1, 60, '3')] };
  const { tab } = tabOf(layoutTab([page1, page2]));
  assert.deepEqual(tab.bars.map((x) => x.index), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(tab.bars[3].events[0].notes[0].fret, 2);
  assert.equal(tab.bars[6].events[0].notes[0].fret, 3);
});

test('шапка: темп, стрій на півтону нижче, капо — у поле capo', () => {
  const { rows, boxes } = staff();
  const header = [
    { str: 'Tune down 1/2 step', x: 42, y: 734, w: 60, h: 8 },
    { str: '= E', x: 52, y: 724, w: 10, h: 8 },
    { str: '= 80', x: 79, y: 689, w: 15, h: 10 },
    { str: 'Capo fret 1', x: 65, y: 667, w: 30, h: 8 },
  ];
  const { tab, warnings } = tabOf(parse(boxes, [...header, note(rows, 1, 60, '0')]));
  assert.equal(tab.tempo, 80);
  assert.deepEqual(tab.tuning, ['Eb4', 'Bb3', 'Gb3', 'Db3', 'Ab2', 'Eb2']);
  assert.equal(tab.capo, 1);
  assert.deepEqual(warnings, []);
});

test('шапка без строю — стандартний стрій і попередження; без темпу й капо — полів немає', () => {
  const { rows, boxes } = staff();
  const { tab, warnings } = tabOf(parse(boxes, [note(rows, 1, 60, '0')]));
  assert.deepEqual(tab.tuning, ['E4', 'B3', 'G3', 'D3', 'A2', 'E2']);
  assert.equal('tempo' in tab, false);
  assert.equal('capo' in tab, false, 'немає позначки капо — немає поля');
  assert.deepEqual(warnings.map((w) => w.code), ['tuning-unknown']);
});

test('результат розкладки з id і sourceHash проходить TabValidator (схема + інваріанти)', () => {
  const { rows, boxes } = staff();
  const text = [{ str: 'Standard tuning', x: 42, y: 735, w: 50, h: 8 }, { str: '= 86', x: 79, y: 720, w: 15, h: 10 },
    note(rows, 1, 60, '0'), note(rows, 4, 60, '7'), note(rows, 5, 90, 'X'), note(rows, 2, 260, '(8)')];
  const { tab } = tabOf(parse(boxes, text));
  const result = createAjvTabValidator().validate({ ...tab, id: 'synthetic', sourceHash: '0'.repeat(64) });
  assert.equal(result.ok, true, JSON.stringify(result));
});

// ---------- Після /code-review M2

test('стан лише з паузами лишається: такти не зникають і нумерація не зсувається', () => {
  const a = staff({ top: 600 });
  const rests = staff({ top: 450 });
  const c = staff({ top: 300 });
  const page = { boxes: [...a.boxes, ...rests.boxes, ...c.boxes], text: [note(a.rows, 1, 60, '1'), note(c.rows, 1, 60, '2')] };
  const { tab } = tabOf(layoutTab([page]));
  assert.deepEqual(tab.bars.map((b) => b.index), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(tab.bars.slice(3, 6).map((b) => b.events), [[], [], []], 'такти 4–6 — паузи');
  assert.equal(tab.bars[6].events[0].notes[0].fret, 2);
});

test('сітка акордів не вирівняна за полями систем — не таб-стан, навіть разом зі справжнім станом', () => {
  const tabStaff = staff({ top: 600 });
  const grid = staff({ top: 740, x0: 175, x1: 417, barlines: [186, 230, 274] });
  const page = { boxes: [...grid.boxes, ...tabStaff.boxes], text: [note(tabStaff.rows, 1, 60, '0')] };
  assert.equal(tabOf(layoutTab([page])).tab.bars.length, 3);
});

test('<n> шрифтом цифри поруч із нотою — окремий натуральний флажолет («Дідько», <5> за 3,7 pt)', () => {
  const { rows, boxes } = staff();
  const zero = note(rows, 2, 60, '0');
  const natural = { str: '<5>', x: zero.x + zero.w + 3.7, y: rows[1] - 2.45, w: 8, h: 7 };
  const events = tabOf(parse(boxes, [zero, natural])).tab.bars[0].events;
  assert.deepEqual(events.map((e) => e.notes), [
    [{ string: 2, fret: 0, techniques: [] }],
    [{ string: 2, fret: 5, techniques: ['harmonic'] }],
  ]);
});

test('<n> дрібнішим шрифтом на тій самій відстані — лад торкання штучного флажолета («Adam», 3,8 pt)', () => {
  const { rows, boxes } = staff();
  const zero = note(rows, 2, 60, '0');
  const touch = { str: '<12>', x: zero.x + zero.w + 3.8, y: rows[1] - 1.75, w: 11, h: 5 };
  const events = tabOf(parse(boxes, [zero, touch])).tab.bars[0].events;
  assert.deepEqual(events.map((e) => e.notes), [[{ string: 2, fret: 0, harmonicFret: 12, techniques: ['artificial-harmonic'] }]]);
});

test('темп — з шапки (найвищий на сторінці), а не перша зміна темпу в текстовому потоці', () => {
  const { rows, boxes } = staff();
  const text = [{ str: '= 120', x: 300, y: rows[0] + 40, w: 15, h: 10 }, { str: '= 86', x: 79, y: 720, w: 15, h: 10 }, note(rows, 1, 60, '0')];
  assert.equal(tabOf(parse(boxes, text)).tab.tempo, 86);
});

test('Drop D — 6-та струна D2; невідомий стрій з «tuning» не на початку — попередження з цим текстом', () => {
  const { rows, boxes } = staff();
  const drop = tabOf(parse(boxes, [{ str: 'Drop D tuning', x: 42, y: 735, w: 50, h: 8 }, note(rows, 1, 60, '0')]));
  assert.deepEqual(drop.tab.tuning, ['E4', 'B3', 'G3', 'D3', 'A2', 'D2']);
  assert.deepEqual(drop.warnings, []);
  const open = tabOf(parse(boxes, [{ str: 'Open G tuning', x: 42, y: 735, w: 50, h: 8 }, note(rows, 1, 60, '0')]));
  assert.deepEqual(open.warnings.map((w) => w.message), ['Стрій «Open G tuning» не розпізнано, прийнято стандартний.']);
});

test('form XObject на сторінці — попередження (матриці форм розкладка не враховує)', () => {
  const { rows, boxes } = staff();
  const result = tabOf(layoutTab([{ boxes, text: [note(rows, 1, 60, '0')], formXObjects: 2 }]));
  assert.ok(result.warnings.some((w) => w.code === 'pdf-form-xobject'));
});
