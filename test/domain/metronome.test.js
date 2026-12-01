// Метроном у домені (M9, ADR-0007, ADR-0027): темп, сітка кліків, пропуск минулих кліків, зміна темпу,
// темп проходу для журналу. Без браузера: «зараз» — число, яке передає тест.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  baseTempo, beatSeconds, clicksDue, createMetronome, effectiveBpm, isTempoPercent, passBpmPercent, retime,
  startTempoTrack, TEMPO_PERCENT, trackTempo,
} from '../../src/domain/metronome.js';

test('темп 50–100 % з кроком 5; базовий × відсоток', () => {
  assert.deepEqual([50, 55, 100].map(isTempoPercent), [true, true, true]);
  assert.deepEqual([45, 105, 52, 70.5, '80', null].map(isTempoPercent), [false, false, false, false, false, false]);
  assert.equal(effectiveBpm(86, 50), 43);
  assert.equal(effectiveBpm(120, 75), 90);
  assert.throws(() => effectiveBpm(86, 40), RangeError);
  assert.throws(() => effectiveBpm(0, 100), RangeError);
  assert.equal(TEMPO_PERCENT.min, 50);
});

test('базовий темп: з табу, а без нього — типовий 90 з позначкою «припущено»', () => {
  assert.deepEqual(baseTempo({ tempo: 86 }), { bpm: 86, assumed: false });
  assert.deepEqual(baseTempo({}), { bpm: 90, assumed: true });
});

test('доля: 4/4 на 60 — секунда; 6/8 на 60 — пів секунди (клік на кожну восьму)', () => {
  assert.equal(beatSeconds(60), 1);
  assert.equal(beatSeconds(60, [6, 8]), 0.5);
  assert.equal(beatSeconds(120, [3, 4]), 0.5);
});

test('clicksDue: кліки на вікно наперед, сильна доля — перша в такті, кожен клік — рівно раз', () => {
  let s = createMetronome({ startAt: 1, bpm: 120, timeSignature: [3, 4] });
  const first = clicksDue(s, 0.9, 0.1);
  assert.deepEqual(first.clicks, []); // перший клік ще поза вікном
  s = first.state;
  const all = [];
  for (let now = 0.9; now < 3; now += 0.025) {
    const due = clicksDue(s, now, 0.1);
    s = due.state;
    all.push(...due.clicks);
  }
  assert.deepEqual(all.map((c) => c.time), [1, 1.5, 2, 2.5, 3]);
  assert.deepEqual(all.map((c) => c.accent), [true, false, false, true, false]);
});

test('clicksDue: таймер проспав (фонова вкладка) — минулі кліки пропущено, а не зіграно пачкою; сітка та сама', () => {
  let s = createMetronome({ startAt: 0, bpm: 60 });
  s = clicksDue(s, 0, 0.1).state; // клік 0
  const late = clicksDue(s, 3.5, 0.1); // проспали кліки 1, 2, 3
  assert.equal(late.skipped, 3);
  assert.deepEqual(late.clicks, []);
  const next = clicksDue(late.state, 3.95, 0.1);
  assert.deepEqual(next.clicks, [{ time: 4, accent: true }]); // 4-й клік — на своєму місці і сильний
});

// Сітка рахується від номера кліку: за годину на 97 BPM похибка нуль, а накопичення `t += beat` дало б дрейф
// округлення. Перевіряємо саме формулу: клік n — рівно anchor + n·beat.
test('clicksDue: година кліків — кожен на anchor + n·beat, без накопиченої похибки', () => {
  const beat = beatSeconds(97);
  let s = createMetronome({ startAt: 0.05, bpm: 97 });
  let n = 0;
  let worst = 0;
  for (let now = 0; now < 3600; now += 0.025) {
    const due = clicksDue(s, now, 0.1);
    s = due.state;
    for (const c of due.clicks) worst = Math.max(worst, Math.abs(c.time - (0.05 + n++ * beat)));
  }
  assert.ok(Math.abs(n - 3600 / beat) <= 2, `${n} кліків`);
  assert.equal(worst, 0);
});

test('retime: новий темп з наступного кліку, сильна доля не зсувається', () => {
  let s = createMetronome({ startAt: 0, bpm: 60 }); // кліки 0, 1, 2…
  const a = clicksDue(s, 0, 1.5); // 0 і 1
  s = retime(a.state, 120); // наступний — на 2 с, далі кожні 0,5 с
  const b = clicksDue(s, 1.6, 1);
  assert.deepEqual(b.clicks.map((c) => c.time), [2, 2.5]);
  assert.deepEqual(b.clicks.map((c) => c.accent), [false, false]);
  const c = clicksDue(b.state, 2.6, 0.5);
  assert.deepEqual(c.clicks, [{ time: 3, accent: true }]); // 4-та доля після 0 — знову сильна
});

// `/code-review` M9: новий розмір під час гри — сильна доля за новою кількістю доль, а не за старою.
test('retime: новий розмір (4/4 → 3/4) — новий такт з наступного кліку, далі акцент кожні 3 кліки', () => {
  let s = createMetronome({ startAt: 0, bpm: 60 });
  s = clicksDue(s, 0, 1.5).state; // кліки 0 (сильний) і 1
  s = retime(s, 60, [3, 4]);
  const due = clicksDue(s, 1.9, 6);
  assert.deepEqual(due.clicks.map((c) => c.accent), [true, false, false, true, false, false]);
});

test('темп проходу: метроном увесь прохід — значення на кінець; вимкнули посеред — null; без метронома — null', () => {
  const on = (percent) => ({ running: true, percent });
  const off = { running: false, percent: 80 };
  // Змінили темп посеред проходу: у журнал — останній.
  assert.equal(passBpmPercent(trackTempo(trackTempo(startTempoTrack(on(60)), on(70)), on(80))), 80);
  // Вимкнули й знову ввімкнули: частина проходу без метронома.
  assert.equal(passBpmPercent(trackTempo(trackTempo(startTempoTrack(on(60)), off), on(60))), null);
  // Вимкнули й не вмикали.
  assert.equal(passBpmPercent(trackTempo(startTempoTrack(on(60)), off)), null);
  // Увімкнули лише посеред проходу: початок був без метронома.
  assert.equal(passBpmPercent(trackTempo(startTempoTrack(off), on(60))), null);
  assert.equal(passBpmPercent(startTempoTrack(off)), null);
  assert.equal(passBpmPercent(startTempoTrack(on(100))), 100);
});
