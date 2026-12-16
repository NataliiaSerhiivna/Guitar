// Відхилена повторна прив'язка курсора (П5, В1, ADR-0032): поведінка знімка tools/proto/resync-v1/listening.js.
// Тести лишено як опис правила, яке міряли (research/guitarset.md, розділ 8): мутації 9 з 10 (ai-log).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAttempt, LISTEN_TOLERANCES, match, nextPass } from '../../tools/proto/resync-v1/listening.js';
import { noteNameToMidi } from '../../src/domain/pitch.js';

const m = noteNameToMidi;

/** Проганяє ноти (назви) через match знімка. @param {any[]} expected @param {string[]} played @param {any} tol */
function play(expected, played, tol) {
  let attempt = createAttempt(expected);
  /** @type {any[]} */
  const verdicts = [];
  for (const name of played) {
    const r = match(expected, attempt, m(name), tol);
    attempt = r.attempt;
    verdicts.push(r.verdict);
  }
  return { attempt, verdicts, summary: { extras: attempt.extras.length, skipped: attempt.statuses.filter((s) => s === 'skip').length } };
}

// ── Повторна прив'язка курсора (П5, ADR-0032) ─────────────────────────────────────────────────────

/** Одиночні події з назв нот, усі в такті 1 (допуски застосунку: вікно 3, `resyncRun` 3). */
const line = (/** @type {string[]} */ names) => names.map((n, i) => ({ bar: 1, event: i, required: [m(n)], optional: [], polyphonic: false }));
/** Курсор на D4 (1), вікно — 2…4; F4 F4 G4 G4 A4 — за вікном, з повторами без паузи, як у GuitarSet 01_SS3-98. */
const LOST = line(['C4', 'D4', 'E4', 'D4', 'E4', 'F4', 'F4', 'G4', 'G4', 'A4', 'B4']);
const APP = LISTEN_TOLERANCES;

test('прив\'язка: три почуті ноти збігаються з групами табу за вікном (повтори злито) — курсор перескакує туди', () => {
  const { attempt, verdicts, summary } = play(LOST, ['C4', 'F4', 'G4', 'A4', 'B4'], APP);
  assert.deepEqual(verdicts.map((v) => v.kind), ['hit', 'extra', 'extra', 'hit', 'hit']);
  assert.deepEqual(verdicts[3], { kind: 'hit', event: 9, octave: false, skipped: [1, 2, 3, 4], resync: [5, 6, 7, 8] });
  assert.deepEqual(attempt.statuses, ['hit', 'skip', 'skip', 'skip', 'skip', 'hit', 'hit', 'hit', 'hit', 'hit', 'hit']);
  assert.equal(summary.extras, 0, 'F4 і G4 — правильні ноти: зайві після прив\'язки знято');
  assert.equal(summary.skipped, 4, 'перескочені події — звичайний пропуск');
});

test('прив\'язка: повтор висоти кількома початками — одна група (злито й у почутому)', () => {
  const { attempt } = play(LOST, ['C4', 'F4', 'F4', 'G4', 'G4', 'A4'], APP);
  assert.equal(attempt.cursor, 10);
  assert.equal(attempt.extras.length, 0);
});

test('прив\'язка: без неї (resyncRun 0) курсор лишається загубленим — тест вище перевіряє саме правило', () => {
  const { attempt, summary } = play(LOST, ['C4', 'F4', 'G4', 'A4', 'B4'], { ...APP, resyncRun: 0 });
  assert.equal(attempt.cursor, 1);
  assert.equal(summary.extras, 4);
});

test('прив\'язка: двох нот замало, а октава прив\'язки не дає (лише точний збіг)', () => {
  assert.equal(play(LOST, ['F4', 'G4'], APP).attempt.cursor, 0, 'почуто лише дві висоти: F4 G4 — серія неповна');
  assert.equal(play(LOST, ['C4', 'F3', 'G3', 'A3'], APP).attempt.cursor, 1);
});

test('прив\'язка: навмисно пропущена нота лишається пропуском (вікно, не прив\'язка)', () => {
  const tabLine = line(['C4', 'D4', 'E4', 'F4', 'G4', 'A4']);
  const { attempt, verdicts, summary } = play(tabLine, ['C4', 'D4', 'F4', 'G4', 'A4'], APP);
  assert.deepEqual(attempt.statuses, ['hit', 'hit', 'skip', 'hit', 'hit', 'hit']);
  assert.equal(summary.skipped, 1);
  assert.ok(verdicts.every((v) => !(v.kind === 'hit' && v.resync)));
});

test('прив\'язка: повтор уже зіграної фрази не кидає курсор уперед на таку саму фразу далі (найближчий збіг — позаду)', () => {
  const tabLine = line(['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'G#4', 'F#4', 'C4', 'D4', 'E4', 'F5']);
  const { attempt, verdicts } = play(tabLine, ['C4', 'D4', 'E4', 'F4', 'C4', 'D4', 'E4'], APP);
  assert.equal(attempt.cursor, 4, 'курсор чекає G4');
  assert.deepEqual(verdicts.slice(4).map((v) => v.kind), ['extra', 'extra', 'extra']);
});

test('прив\'язка: збіг у вікні — звичайне влучання з пропуском, без перескоку прив\'язки', () => {
  const tabLine = line(['C4', 'D4', 'E4', 'F4', 'G4', 'A4']);
  const { verdicts } = play(tabLine, ['C4', 'D4', 'E4', 'G4'], APP);
  assert.deepEqual(verdicts[3], { kind: 'hit', event: 4, octave: false, skipped: [3] });
});

test('nextPass: почуті висоти для прив\'язки скинуто', () => {
  const done = play(LOST, ['C4', 'F4', 'G4'], APP).attempt;
  assert.equal(done.recent.length, 3);
  assert.deepEqual(nextPass(LOST, done, APP).recent, []);
});

test('прив\'язка: збіги позаду й попереду на рівній відстані — перескоку немає (позаду перемагає)', () => {
  const tabLine = line(['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'F#4', 'G#4', 'A#4', 'C#5', 'D#5', 'F5', 'G5', 'C4', 'D4', 'E4', 'A5']);
  const head = ['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'F#4', 'G#4', 'A#4'];
  const { attempt } = play(tabLine, [...head, 'C4', 'D4', 'E4'], APP);
  assert.equal(attempt.cursor, 10, 'кінці збігів 2 і 16 — обидва за 7 подій від останньої влученої (9)');
});
