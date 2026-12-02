// Читання анотацій GuitarSet (tools/lib/guitarset.mjs): синтетичний JAMS, без справжніх файлів набору.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CHORD_ONSET_MS, SPLIT, breakdown, centsAgainstContour, centsStats, expectedFromExcerpt, groupEvents, halfOf, readJams, stringFromDataSource, summarizeExcerpts,
} from '../../tools/lib/guitarset.mjs';

const NAME = '03_SS2-88-F_solo.jams';

/** JAMS з нотами `{ ds, t, dur, midi }` на струнах GuitarSet ("0" — E2) і контуром на кожній струні. */
function jams(/** @type {{ ds: string, t: number, dur: number, midi: number }[]} */ notes, { strings = 6 } = {}) {
  const sources = Array.from({ length: strings }, (_, i) => String(i));
  return {
    file_metadata: { duration: 10 },
    annotations: [
      ...sources.map((ds) => ({
        namespace: 'note_midi',
        annotation_metadata: { data_source: ds },
        data: notes.filter((n) => n.ds === ds).map((n) => ({ time: n.t, duration: n.dur, value: n.midi, confidence: null })),
      })),
      ...sources.map((ds) => ({
        namespace: 'pitch_contour',
        annotation_metadata: { data_source: ds },
        data: { time: [0, 0.01], duration: [0, 0], value: [{ voiced: true, frequency: 100 }, { voiced: false, frequency: 0 }], confidence: [null, null] },
      })),
      { namespace: 'tempo', annotation_metadata: { data_source: '' }, data: [{ time: 0, duration: 10, value: 88 }] },
    ],
  };
}

test('stringFromDataSource: "0" (E2) — 6-та струна, "5" (E4) — 1-ша, "2" — 4-та, "3" — 3-тя (G)', () => {
  assert.deepEqual(['0', '5', '2', '3'].map(stringFromDataSource), [6, 1, 4, 3]);
});

test('readJams: назва → гітарист, стиль, темп, тональність, режим; ноти відсортовано за часом', () => {
  const r = readJams(NAME, jams([
    { ds: '3', t: 1, dur: 0.5, midi: 60.1 },
    { ds: '0', t: 0.2, dur: 0.3, midi: 40 },
  ]));
  assert.ok(r.ok);
  const { notes, contours, ...meta } = r.excerpt;
  assert.deepEqual(meta, { id: '03_SS2-88-F_solo', player: '03', style: 'SS', tempo: 88, key: 'F', mode: 'solo', duration: 10 });
  assert.deepEqual(notes, [{ string: 6, midi: 40, t: 0.2, dur: 0.3 }, { string: 3, midi: 60.1, t: 1, dur: 0.5 }]);
  assert.equal(contours.length, 6);
  assert.deepEqual(contours[0], { string: 6, frames: 2, voiced: 1, points: [{ t: 0, hz: 100 }] });
});

test('readJams: усі помилки разом — назва, струн менше 6, неправильна нота', () => {
  const bad = jams([{ ds: '1', t: 0, dur: 0, midi: 50 }], { strings: 5 });
  const r = readJams('song.jams', bad);
  assert.equal(r.ok, false);
  assert.ok(!r.ok);
  assert.equal(r.errors.length, 4, r.errors.join('\n'));
  assert.match(r.errors.join('\n'), /назва/);
  assert.match(r.errors.join('\n'), /note_midi є для 5 струн/);
  assert.match(r.errors.join('\n'), /pitch_contour є для 5 струн/);
  assert.match(r.errors.join('\n'), /неправильна нота/);
});

test('groupEvents: початки в межах CHORD_ONSET_MS — акорд; «чиста» — одиночна, коли нічого не звучить', () => {
  const n = (/** @type {number} */ string, /** @type {number} */ t, /** @type {number} */ dur) => ({ string, midi: 60, t, dur });
  const step = CHORD_ONSET_MS / 1000;
  const notes = [
    n(6, 0, 0.5), n(5, step, 0.5), // акорд: друга нота рівно на межі
    n(3, 1, 0.2), // чиста
    n(2, 2, 1), n(1, 2.5, 0.2), // друга одиночна, але на її початку звучить перша
    n(4, 2 + step + 0.001, 0.1), // не акорд з нотою на 2 с: трохи далі за межу
  ].sort((a, b) => a.t - b.t);
  const events = groupEvents(notes);
  assert.deepEqual(events.map((e) => [e.notes.length, e.clean]), [[2, false], [1, true], [1, true], [1, false], [1, false]]);
});

test('SPLIT і halfOf: шість гітаристів, кожен рівно в одній половині', () => {
  assert.deepEqual([...SPLIT.tune, ...SPLIT.check].sort(), ['00', '01', '02', '03', '04', '05']);
  assert.equal(halfOf('01'), 'tune');
  assert.equal(halfOf('05'), 'check');
  assert.throws(() => halfOf('06'));
});

test('summarizeExcerpts: ноти на 3-й струні й чисті одиночні на ній', () => {
  const r = readJams(NAME, jams([
    { ds: '3', t: 0, dur: 0.2, midi: 57 }, // G-струна, чиста
    { ds: '3', t: 1, dur: 0.2, midi: 57 }, { ds: '4', t: 1.01, dur: 0.2, midi: 62 }, // акорд
  ]));
  assert.ok(r.ok);
  const s = summarizeExcerpts([r.excerpt]);
  assert.deepEqual(
    [s.notes, s.single, s.chords, s.clean, s.gNotes, s.cleanG, s.withContours, s.contourFrames, s.contourVoiced],
    [3, 1, 1, 1, 2, 1, 1, 12, 6],
  );
});

test('expectedFromExcerpt: акорд — поліфонічна подія з округленими висотами; одиночна на 3-й струні позначена', () => {
  const r = readJams(NAME, jams([
    { ds: '3', t: 0, dur: 0.2, midi: 57.2 }, // G-струна, одиночна
    { ds: '0', t: 3, dur: 0.2, midi: 40 }, { ds: '1', t: 3.01, dur: 0.2, midi: 44.8 }, // акорд у такті 2 (88 уд/хв, 4/4)
  ]));
  assert.ok(r.ok);
  const { expected, meta } = expectedFromExcerpt(r.excerpt);
  assert.deepEqual(expected, [
    { bar: 1, event: 0, required: [57], optional: [], polyphonic: false },
    { bar: 2, event: 0, required: [40, 45], optional: [], polyphonic: true },
  ]);
  assert.deepEqual(meta, [{ chord: false, g: true }, { chord: true, g: false }]);
});

test('breakdown: влучання, октава й пропуски окремо для одиночних, 3-ї струни й акордів', () => {
  const meta = [{ chord: false, g: true }, { chord: false, g: false }, { chord: true, g: false }];
  const b = breakdown(meta, { statuses: ['hit', 'skip', 'hit'], octave: [true, false, false] });
  assert.deepEqual(b, {
    single: { events: 2, hits: 1, octave: 1, skipped: 1 },
    g: { events: 1, hits: 1, octave: 1, skipped: 0 },
    chord: { events: 1, hits: 1, octave: 0, skipped: 0 },
  });
});

test('centsAgainstContour: центр вікна, лише монофонічні моменти; centsStats відділяє октаву', () => {
  const contours = [
    { string: 3, frames: 3, voiced: 3, points: [{ t: 0.1, hz: 200 }, { t: 0.2, hz: 200 }, { t: 0.3, hz: 200 }] },
    { string: 2, frames: 1, voiced: 1, points: [{ t: 0.3, hz: 250 }] },
  ];
  const frames = [
    { t: 120, pitch: { hz: 202 } }, // центр 0,1 с: лише 3-тя струна
    { t: 220, pitch: { hz: 400 } }, // октава вгору
    { t: 320, pitch: { hz: 200 } }, // центр 0,3 с: звучать дві струни — не рахується
    { t: 150, pitch: null },
  ];
  const c = centsAgainstContour(frames, contours, 40);
  assert.deepEqual(c.map((x) => [x.string, Math.round(x.cents)]), [[3, 17], [3, 1200]]);
  assert.deepEqual(centsStats([...c.map((x) => x.cents), 300]).octave, 1);
  assert.equal(centsStats([...c.map((x) => x.cents), 300]).other, 1);
});
