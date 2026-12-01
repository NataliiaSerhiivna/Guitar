// Режим «слухаю» (M10): очікувані події, початки нот, match і підсумок — чисті функції в Node.
// Випадки з plan.md (M10): влучання, промах, пропуск, зайва нота, поліфонічна подія (ADR-0011),
// ноти в дужках (ADR-0015, три тести зі «Знахідок»), октава і нота, що ще звучить (знахідка M8).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import {
  createAttempt,
  createOnsetState,
  expectedSequence,
  isFinished,
  LISTEN_TOLERANCES,
  match,
  nextPass,
  summarize,
  trackOnset,
} from '../../src/domain/listening.js';
import { midiToHz, noteNameToMidi } from '../../src/domain/pitch.js';
import { TUNINGS } from '../../src/domain/tuner.js';

/** @typedef {import('../../src/domain/tab-schema.js').Note} Note */
/** @typedef {import('../../src/domain/listening.js').ExpectedEvent} ExpectedEvent */

const m = noteNameToMidi;
const TOL = { ...LISTEN_TOLERANCES, lookahead: 2, octaves: 1, ringEvents: 1 };

/**
 * Таб з тактів; подія — масив нот `[струна, лад, ...прийоми]`.
 * @param {Array<Array<Array<[number, number, ...string[]]>>>} bars
 */
function tab(bars) {
  return {
    tuning: [...TUNINGS.standard],
    bars: bars.map((events, b) => ({
      index: b + 1,
      events: events.map((notes, e) => ({
        index: e,
        notes: notes.map(([string, fret, ...techniques]) => /** @type {Note} */ ({ string, fret, techniques })),
      })),
    })),
  };
}

/**
 * Проганяє ноти (назви) через match.
 * @param {ExpectedEvent[]} expected
 * @param {string[]} played
 * @param {typeof TOL} [tol]
 */
function play(expected, played, tol = TOL) {
  let attempt = createAttempt(expected);
  /** @type {import('../../src/domain/listening.js').Verdict[]} */
  const verdicts = [];
  for (const name of played) {
    const result = match(expected, attempt, m(name), tol);
    attempt = result.attempt;
    verdicts.push(result.verdict);
  }
  return { attempt, verdicts, summary: summarize(expected, attempt) };
}

// Мелодія на 1-й струні: E4 F4 G4 A4 B4 (лади 0 1 3 5 7).
const MELODY = expectedSequence(tab([[[[1, 0]], [[1, 1]], [[1, 3]]], [[[1, 5]], [[1, 7]]]]));

test('expectedSequence: висоти з notePitch, такти й індекси подій, фільтр тактів', () => {
  assert.deepEqual(
    MELODY.map((e) => [e.bar, e.event, e.required]),
    [[1, 0, [m('E4')]], [1, 1, [m('F4')]], [1, 2, [m('G4')]], [2, 0, [m('A4')]], [2, 1, [m('B4')]]],
  );
  const bar2 = expectedSequence(tab([[[[1, 0]]], [[[1, 5]]], [[[1, 7]]]]), { fromBar: 2, toBar: 2 });
  assert.deepEqual(bar2.map((e) => e.bar), [2]);
});

test('expectedSequence: нота в дужках — необов\'язкова; подія лише з X не перевіряється; ≥ 2 обов\'язкові ноти — поліфонічна', () => {
  const t = tab([[[[1, 0], [2, 1, 'parenthesized']], [[5, 0, 'mute']], [[3, 2], [4, 2]]]]);
  t.bars[0].events[1].notes[0] = { string: 5, techniques: ['mute'] };
  const seq = expectedSequence(t);
  assert.equal(seq.length, 2);
  // Обов'язкова нота з нотою в дужках — не акорд: перевіряється одна нота (/code-review M10).
  assert.deepEqual(seq[0], { bar: 1, event: 0, required: [m('E4')], optional: [m('C4')], polyphonic: false });
  assert.equal(seq[1].event, 2);
  assert.equal(seq[1].polyphonic, true);
});

test('влучання: усі ноти по черзі — точність 100 %, без помилок, пройдено', () => {
  const { verdicts, summary } = play(MELODY, ['E4', 'F4', 'G4', 'A4', 'B4']);
  assert.deepEqual(verdicts.map((v) => v.kind), ['hit', 'hit', 'hit', 'hit', 'hit']);
  assert.equal(summary.accuracy, 1);
  assert.equal(summary.mistakes, 0);
  assert.equal(summary.completed, true);
});

test('промах: неправильна нота — зайва, курсор чекає; потім правильна — влучання', () => {
  const { attempt, verdicts, summary } = play(MELODY, ['E4', 'C5', 'F4']);
  assert.deepEqual(verdicts.map((v) => v.kind), ['hit', 'extra', 'hit']);
  assert.equal(attempt.cursor, 2);
  assert.equal(summary.extras, 1);
  assert.deepEqual(summary.problemBars, [{ bar: 1, mistakes: 1 }]);
});

test('пропуск: зіграно ноту наступної події — пропущену позначено, курсор за влученою', () => {
  const { attempt, verdicts, summary } = play(MELODY, ['E4', 'G4', 'A4', 'B4']);
  assert.deepEqual(verdicts[1], { kind: 'hit', event: 2, octave: false, skipped: [1] });
  assert.deepEqual(attempt.statuses, ['hit', 'skip', 'hit', 'hit', 'hit']);
  assert.equal(summary.accuracy, 4 / 5);
  assert.equal(summary.skipped, 1);
  assert.equal(summary.mistakes, 1);
});

test('пропуск: далі, ніж lookahead, — не пропуск, а зайва нота', () => {
  const { verdicts } = play(MELODY, ['E4', 'B4'], { ...TOL, lookahead: 2 });
  assert.equal(verdicts[1].kind, 'extra');
  const wide = play(MELODY, ['E4', 'B4'], { ...TOL, lookahead: 3 });
  assert.deepEqual(wide.verdicts[1], { kind: 'hit', event: 4, octave: false, skipped: [1, 2, 3] });
});

test('зайва нота між правильними — помилка в такті курсора, точність не падає', () => {
  const { summary } = play(MELODY, ['E4', 'F4', 'G4', 'D5', 'A4', 'B4']);
  assert.equal(summary.accuracy, 1);
  assert.equal(summary.extras, 1);
  assert.deepEqual(summary.problemBars, [{ bar: 2, mistakes: 1 }]);
});

test('поліфонічна подія (ADR-0011): зараховано, якщо зіграно хоча б одну з нот', () => {
  const chord = expectedSequence(tab([[[[1, 0], [5, 0]], [[1, 3]]]]));
  assert.equal(chord[0].polyphonic, true);
  for (const note of ['E4', 'A2']) {
    const { verdicts } = play(chord, [note]);
    assert.equal(verdicts[0].kind, 'hit', note);
  }
});

test('нота в дужках пропущена — точність 100 % (знахідка M2, ADR-0015)', () => {
  const seq = expectedSequence(tab([[[[1, 0]], [[1, 1, 'parenthesized']], [[1, 3]]]]));
  const { attempt, summary } = play(seq, ['E4', 'G4']);
  assert.deepEqual(attempt.statuses, ['hit', 'optional-skip', 'hit']);
  assert.equal(summary.accuracy, 1);
  assert.equal(summary.mistakes, 0);
  assert.equal(summary.required, 2);
});

test('нота в дужках зіграна — влучання', () => {
  const seq = expectedSequence(tab([[[[1, 0]], [[1, 1, 'parenthesized']], [[1, 3]]]]));
  const { attempt, verdicts } = play(seq, ['E4', 'F4', 'G4']);
  assert.equal(verdicts[1].kind, 'hit');
  assert.deepEqual(attempt.statuses, ['hit', 'hit', 'hit']);
});

test('нота в дужках не займає вікно lookahead: дві поспіль не заважають знайти наступну обов\'язкову', () => {
  const seq = expectedSequence(tab([[[[1, 0]], [[1, 1, 'parenthesized']], [[1, 2, 'parenthesized']], [[1, 3]], [[1, 5]]]]));
  const { verdicts, summary } = play(seq, ['E4', 'A4'], { ...TOL, lookahead: 1 });
  assert.equal(verdicts[1].kind, 'extra');
  const ok = play(seq, ['E4', 'G4'], { ...TOL, lookahead: 1 });
  assert.equal(ok.summary.mistakes, 0);
  assert.equal(summary.extras, 1);
});

test('подія з нотою в дужках і звичайною: обов\'язкова лише звичайна', () => {
  const seq = expectedSequence(tab([[[[1, 0], [2, 1, 'parenthesized']], [[1, 3]]]]));
  // Зіграно лише ноту в дужках: не влучання і не помилка, курсор стоїть.
  const only = play(seq, ['C4', 'G4']);
  assert.deepEqual(only.verdicts[0], { kind: 'optional', event: 0 });
  assert.deepEqual(only.attempt.statuses, ['skip', 'hit']);
  assert.equal(only.summary.extras, 0);
  // Звичайна зіграна — влучання.
  assert.equal(play(seq, ['E4']).verdicts[0].kind, 'hit');
});

test('нота в дужках під курсором не заступає наступну подію з тією самою висотою (/code-review M10)', () => {
  // Подія 0: A3 і (E4) — продовження ліги; подія 1: E4. A3 не почуто, зіграно E4 — це подія 1, а не нота в дужках.
  const seq = expectedSequence(tab([[[[4, 7], [1, 0, 'parenthesized']], [[1, 0]], [[1, 1]]]]));
  const { verdicts, attempt } = play(seq, ['E4', 'F4']);
  assert.deepEqual(verdicts[0], { kind: 'hit', event: 1, octave: false, skipped: [0] });
  assert.deepEqual(attempt.statuses, ['skip', 'hit', 'hit']);
});

test('ringEvents 0 — нічого не звучить (slice(-0) не бере всю історію)', () => {
  const { verdicts } = play(MELODY, ['E4', 'F4', 'E4'], { ...TOL, ringEvents: 0 });
  assert.equal(verdicts[2].kind, 'extra');
});

test('октава (знахідка M8): нота на октаву вище чи нижче — влучання з позначкою, рахується окремо', () => {
  const { verdicts, summary } = play(MELODY, ['E5', 'F3', 'G4']);
  assert.deepEqual(verdicts.map((v) => v.kind === 'hit' && v.octave), [true, true, false]);
  assert.equal(summary.octaveHits, 2);
  assert.equal(summary.hits, 3);
  const strict = play(MELODY, ['E5'], { ...TOL, octaves: 0 });
  assert.equal(strict.verdicts[0].kind, 'extra');
});

test('octaves: дві октави — влучання лише при octaves 2; три — ніколи', () => {
  assert.equal(play(MELODY, ['E6'], { ...TOL, octaves: 1 }).verdicts[0].kind, 'extra');
  assert.equal(play(MELODY, ['E2'], { ...TOL, octaves: 2 }).verdicts[0].kind, 'hit');
  assert.equal(play(MELODY, ['E1'], { ...TOL, octaves: 2 }).verdicts[0].kind, 'extra');
});

test('точний збіг наперед важливіший за октавний відзвук (такт 2 «Мовчати»: D3 після D4)', () => {
  // G3 D4 G4 D3: після влучення D4 зіграно D3 — це наступна-після-курсора подія, а не відзвук D4.
  const seq = expectedSequence(tab([[[[3, 0]], [[2, 3]], [[1, 3]], [[4, 0]]]]));
  const { verdicts } = play(seq, ['G3', 'D4', 'D3'], { ...TOL, ringEvents: 2, lookahead: 2 });
  assert.deepEqual(verdicts[2], { kind: 'hit', event: 3, octave: false, skipped: [2] });
});

test('октавний відзвук важливіший за октавний збіг наперед', () => {
  // E4 F4 E5: після F4 звучить E4 на октаву вище (помилка детектора на згасанні) — це не подія E5.
  const seq = expectedSequence(tab([[[[1, 0]], [[1, 1]], [[1, 3]], [[1, 12]]]]));
  const { verdicts } = play(seq, ['E4', 'F4', 'E3'], { ...TOL, ringEvents: 2, lookahead: 2, octaves: 1 });
  assert.equal(verdicts[2].kind, 'ringing');
});

test('нота ще звучить (знахідка M8): повтор щойно влученої ноти чи її октави ігнорується', () => {
  const { verdicts, summary } = play(MELODY, ['E4', 'E4', 'E5', 'F4']);
  assert.deepEqual(verdicts.map((v) => v.kind), ['hit', 'ringing', 'ringing', 'hit']);
  assert.equal(summary.mistakes, 0);
});

test('ringEvents: ноти двох останніх влучених подій ще звучать і не перестрибують курсор', () => {
  // A3 E4 A4 A3 E4 — як такт 1 «Мовчати»: відзвук E4 після A4 є і далі в табі (подія 4).
  const seq = expectedSequence(tab([[[[4, 7]], [[3, 9]], [[2, 10]], [[4, 7]], [[3, 9]]]]));
  const one = play(seq, ['A3', 'E4', 'A4', 'E4'], { ...TOL, ringEvents: 1, lookahead: 2 });
  assert.deepEqual(one.verdicts[3], { kind: 'hit', event: 4, octave: false, skipped: [3] });
  const two = play(seq, ['A3', 'E4', 'A4', 'E4', 'A3'], { ...TOL, ringEvents: 2, lookahead: 2 });
  assert.deepEqual(two.verdicts.map((v) => v.kind), ['hit', 'hit', 'hit', 'ringing', 'hit']);
});

test('повтор тієї самої ноти в табі — влучання наступної події, а не «звучить»', () => {
  const seq = expectedSequence(tab([[[[1, 0]], [[1, 0]], [[1, 3]]]]));
  const { verdicts } = play(seq, ['E4', 'E4', 'G4']);
  assert.deepEqual(verdicts.map((v) => v.kind === 'hit' && v.event), [0, 1, 2]);
});

test('форшлаг (знахідка M2, відкладено): у моделі не позначений, тож пропущений форшлаг — пропуск', () => {
  // Такт 8 «Гарно так»: короткий форшлаг перед основною нотою. Позначки в моделі немає (ADR-0025),
  // тож він обов'язковий, і якщо YIN його не почув — це пропуск. Тест фіксує відоме обмеження.
  const seq = expectedSequence(tab([[[[1, 0]], [[1, 2]], [[1, 3]]]]));
  assert.equal(play(seq, ['E4', 'G4']).summary.skipped, 1);
});

test('після кінця фрагмента ноти нічого не змінюють; стан не мутується', () => {
  const first = play(MELODY, ['E4', 'F4', 'G4', 'A4', 'B4']);
  assert.equal(isFinished(MELODY, first.attempt), true);
  const before = JSON.stringify(first.attempt);
  const after = match(MELODY, first.attempt, m('C5'), TOL);
  assert.deepEqual(after.verdict, { kind: 'finished' });
  assert.equal(JSON.stringify(first.attempt), before);
});

test('підсумок: недограні події знижують точність, але не помилки; найпроблемніші такти — за спаданням', () => {
  const { summary } = play(MELODY, ['E4', 'G4', 'C6', 'C6']);
  assert.equal(summary.unplayed, 2);
  assert.equal(summary.completed, false);
  assert.equal(summary.accuracy, 2 / 5);
  assert.equal(summary.mistakes, 3);
  assert.deepEqual(summary.problemBars, [{ bar: 2, mistakes: 2 }, { bar: 1, mistakes: 1 }]);
  const empty = summarize([], createAttempt([]));
  assert.equal(empty.accuracy, null);
});

test('підсумок: проблемні такти впорядковано за кількістю помилок, далі за номером', () => {
  const { summary } = play(MELODY, ['E4', 'C6', 'C6', 'F4', 'G4', 'C6', 'A4', 'B4']);
  assert.deepEqual(summary.problemBars, [{ bar: 1, mistakes: 2 }, { bar: 2, mistakes: 1 }]);
});

// ── trackOnset ───────────────────────────────────────────────────────────────────────────────────────

/**
 * Кадри кожні 21 мс: `[назва ноти | null (немає кадру), центи]`.
 * @param {Array<[string | null, number?]>} spec
 */
function frames(spec) {
  return spec.flatMap(([name, cents = 0], i) => (name ? [{ hz: midiToHz(m(name) + cents / 100), t: 21 * i }] : []));
}

/** @param {{ hz: number, t: number }[]} fs @param {Partial<typeof LISTEN_TOLERANCES>} [opts] */
function onsets(fs, opts = {}) {
  let state = createOnsetState();
  /** @type {{ midi: number, t: number }[]} */
  const out = [];
  for (const f of fs) {
    const r = trackOnset(state, f, { a4: 440, ...LISTEN_TOLERANCES, ...opts });
    state = r.state;
    if (r.onset) out.push(r.onset);
  }
  return out;
}

test('trackOnset: minFrames кадрів підряд — один початок з часом першого кадру', () => {
  const fs = frames([['A3'], ['A3'], ['A3'], ['A3'], ['A3']]);
  assert.deepEqual(onsets(fs, { minFrames: 3 }), [{ midi: m('A3'), t: 0 }]);
  assert.deepEqual(onsets(fs.slice(0, 2), { minFrames: 3 }), []);
});

test('trackOnset: зміна ноти — новий початок; коротка інша нота (атака) — ні', () => {
  const fs = frames([['A3'], ['A3'], ['A3'], ['C2'], ['E4'], ['E4'], ['E4']]);
  assert.deepEqual(onsets(fs, { minFrames: 3 }).map((o) => o.midi), [m('A3'), m('E4')]);
});

test('trackOnset: пропуск кадрів (тиша) обриває ноту — та сама нота після нього — новий початок', () => {
  const fs = frames([['A3'], ['A3'], ['A3'], [null], [null], ['A3'], ['A3'], ['A3']]);
  assert.equal(onsets(fs, { minFrames: 3, maxGapMs: 40 }).length, 2);
  // Один пропущений кадр (42 мс) — теж обрив при 40 мс; при 50 мс — та сама нота.
  const one = frames([['A3'], ['A3'], ['A3'], [null], ['A3'], ['A3'], ['A3']]);
  assert.equal(onsets(one, { minFrames: 3, maxGapMs: 50 }).length, 1);
});

test('trackOnset: кадр далі за centsTolerance не належить ноті й обриває серію', () => {
  const fs = frames([['A3', 40], ['A3', 40], ['A3', 40]]);
  assert.equal(onsets(fs, { minFrames: 3, centsTolerance: 50 }).length, 1);
  assert.equal(onsets(fs, { minFrames: 3, centsTolerance: 35 }).length, 0);
});

test('trackOnset: ноти рахуються від A4 з налаштувань', () => {
  // Звук на 60 центів нижче A4 (440): при A4 = 440 це G#4, при A4 ≈ 425 Гц — рівно A4.
  const low = [0, 21, 42].map((t) => ({ hz: midiToHz(m('A4') - 0.6), t }));
  assert.deepEqual(onsets(low, { minFrames: 3 }).map((o) => o.midi), [m('G#4')]);
  assert.deepEqual(onsets(low, /** @type {any} */ ({ minFrames: 3, a4: midiToHz(m('A4') - 0.6) })).map((o) => o.midi), [m('A4')]);
});

// ── Приватна фікстура: такти 1–4 «Мовчати» ─────────────────────────────────────────────────────────

const MOVCHATY = new URL('../fixtures/private/movchaty-bars-1-4.json', import.meta.url);

test('«Мовчати», такти 1–4: 26 очікуваних подій, штучний флажолет — E6, зіграні по черзі — 100 %', { skip: !existsSync(MOVCHATY) && 'немає приватної фікстури' }, () => {
  const seq = expectedSequence(JSON.parse(readFileSync(MOVCHATY, 'utf8')));
  assert.equal(seq.length, 26);
  assert.deepEqual(seq[0].required.sort(), [m('A3'), m('E6')].sort());
  let attempt = createAttempt(seq);
  for (const e of seq) attempt = match(seq, attempt, e.required[0], LISTEN_TOLERANCES).attempt;
  assert.equal(summarize(seq, attempt).accuracy, 1);
});

// ── Зациклення (M9, ADR-0027) ────────────────────────────────────────────────────────────────────

test('nextPass: курсор на початку, стани скинуто — новий прохід рахується з нуля', () => {
  const expected = expectedSequence(tab([[[[1, 0]], [[1, 1]], [[1, 3]]]]));
  const done = play(expected, ['E4', 'F4', 'G4']).attempt;
  const fresh = nextPass(expected, done, TOL);
  assert.equal(fresh.cursor, 0);
  assert.deepEqual(fresh.statuses, [null, null, null]);
  assert.deepEqual(fresh.extras, []);
  assert.deepEqual(summarize(expected, fresh), summarize(expected, createAttempt(expected)));
});

// Без перенесення «ще звучить» відзвук G4 (останньої ноти фрагмента) на початку нового проходу був би зайвою нотою.
test('nextPass: остання нота попереднього проходу ще звучить — не зайва; перша нота нового — влучання', () => {
  const expected = expectedSequence(tab([[[[1, 0]], [[1, 1]], [[1, 3]]]]));
  let attempt = nextPass(expected, play(expected, ['E4', 'F4', 'G4']).attempt, TOL);
  const ring = match(expected, attempt, m('G4'), TOL);
  assert.equal(ring.verdict.kind, 'ringing');
  attempt = ring.attempt;
  assert.equal(match(expected, attempt, m('E4'), TOL).verdict.kind, 'hit');
  assert.equal(summarize(expected, attempt).extras, 0);
});

test('nextPass: фрагмент починається тією самою нотою, якою закінчився, — це влучання, а не відзвук', () => {
  const expected = expectedSequence(tab([[[[1, 0]], [[1, 1]], [[1, 0]]]]));
  const attempt = nextPass(expected, play(expected, ['E4', 'F4', 'E4']).attempt, TOL);
  const r = match(expected, attempt, m('E4'), TOL);
  assert.equal(r.verdict.kind, 'hit');
  assert.equal(r.attempt.cursor, 1);
});
