// Сервіс Practice (M11, ADR-0026): спроба «слухаю» → подія в журнал. Справжній Listen, адаптери в пам'яті,
// фейковий мікрофон і годинник: тест «грає» висоти кадрами і перевіряє, що лежить у журналі.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStores } from '../../src/adapters/memory/memory-stores.js';
import { createListen } from '../../src/app/listen.js';
import { createPractice } from '../../src/app/practice.js';
import { createProgress } from '../../src/app/progress.js';
import { LISTEN_TOLERANCES } from '../../src/domain/listening.js';
import { midiToHz, noteNameToMidi } from '../../src/domain/pitch.js';

/** @typedef {import('../../src/ports/pitch-stream.js').PitchEvent} PitchEvent */

// E4 F4 G4 у такті 1, A4 у такті 2 (1-ша струна) — той самий таб, що в listen.test.js.
const TAB = /** @type {import('../../src/domain/tab-schema.js').Tab} */ ({
  id: 't',
  schemaVersion: 1,
  sourceHash: 't',
  tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'],
  bars: [
    { index: 1, events: [0, 1, 3].map((fret, index) => ({ index, notes: [{ string: 1, fret, techniques: [] }] })) },
    { index: 2, events: [{ index: 0, notes: [{ string: 1, fret: 5, techniques: [] }] }] },
  ],
});

function setup({ failAppend = false, failMicStop = false, metronomeOn = false, percent = 100, appendDelay = /** @type {(n: number) => number} */ (() => 5) } = {}) {
  const stores = createMemoryStores();
  /** @type {Set<(e: PitchEvent) => void>} */
  const active = new Set();
  let t = 0;
  let now = 1_000_000;
  let id = 0;
  const pitchStream = {
    /** @param {(e: PitchEvent) => void} onPitch */
    async start(onPitch) {
      await new Promise((r) => setTimeout(r, 5));
      active.add(onPitch);
      return {
        stop: async () => {
          active.delete(onPitch);
          if (failMicStop) throw new Error('worklet не відповів');
        },
      };
    },
  };
  const listen = createListen({ pitchStream, settings: stores.settings.reader });
  let appends = 0;
  const sessions = {
    /** @param {import('../../src/domain/records.js').SessionEvent} event */
    async append(event) {
      appends += 1;
      // Пауза між викликом і записом: одночасні stop() встигли б записати двічі без спільного промісу.
      await new Promise((r) => setTimeout(r, appendDelay(appends)));
      if (failAppend) throw new Error('диск повний');
      return stores.sessions.writer.append(event);
    },
  };
  // Метроном — лише стан і підписка (як у compose): тест сам вмикає, вимикає і змінює темп.
  let metronomeStatus = { running: metronomeOn, percent };
  /** @type {Set<(s: typeof metronomeStatus) => void>} */
  const listeners = new Set();
  const metronome = {
    status: () => metronomeStatus,
    /** @param {(s: typeof metronomeStatus) => void} fn */
    subscribe(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
  };
  const practice = createPractice({ listen, sessions, clock: { now: () => now }, ids: { newId: () => `e${(id += 1)}` }, metronome });
  const progress = createProgress({
    sessions: stores.sessions.reader,
    songs: stores.songs.reader,
    calendar: { dayOf: () => '2026-12-01' },
    practice,
  });
  return {
    practice,
    progress,
    active,
    log: () => stores.sessions.reader.listAll(),
    listeners: () => listeners.size,
    /** @param {Partial<typeof metronomeStatus>} next */
    setMetronome(next) {
      metronomeStatus = { ...metronomeStatus, ...next };
      for (const fn of listeners) fn(metronomeStatus);
    },
    appends: () => appends,
    /** @param {number} ms */
    wait: (ms) => void (now += ms),
    /** @param {string} name */
    play(name) {
      for (let i = 0; i < LISTEN_TOLERANCES.minFrames; i += 1) {
        for (const f of active) f({ hz: midiToHz(noteNameToMidi(name)), confidence: 0.99, t: (t += 21) });
      }
      t += 200;
    },
  };
}

test('Practice: після «Стоп» спроба лежить у журналі — пісня, такти, тривалість, точність, проблемні такти', async () => {
  const s = setup();
  const session = await s.practice.listen('song-1', TAB, {}, () => {});
  s.wait(90_000);
  s.play('E4');
  s.play('G4'); // F4 пропущено
  const result = await session.stop();
  assert.equal(result.journal, 'saved');
  assert.equal(result.summary.hits, 2);
  assert.deepEqual(await s.log(), [
    {
      id: 'e1',
      songId: 'song-1',
      at: 1_090_000,
      type: 'attempt-finished',
      durationMs: 90_000,
      bpmPercent: null, // метроном не вмикали (ADR-0027)
      fromBar: 1,
      toBar: 2,
      accuracy: 0.5,
      mistakes: 1,
      problemBars: [1],
    },
  ]);
  assert.equal(s.active.size, 0);
});

test('Practice: виділені такти — у події саме вони', async () => {
  const s = setup();
  const session = await s.practice.listen('song-1', TAB, { fromBar: 2, toBar: 2 }, () => {});
  s.play('A4');
  await session.stop();
  const [event] = await s.log();
  assert.deepEqual([event.fromBar, event.toBar, event.accuracy], [2, 2, 1]);
});

test('Practice: «Слухаю → Стоп» без жодної ноти — у журналі нічого', async () => {
  const s = setup();
  const session = await s.practice.listen('song-1', TAB, {}, () => {});
  const result = await session.stop();
  assert.equal(result.journal, 'empty');
  assert.deepEqual(await s.log(), []);
});

// CLAUDE.md, правило 11. Без спільного промісу (`stopping ??=`) обидва виклики дійшли б до append,
// і в журналі було б дві події однієї спроби.
test('Practice: два одночасні stop() — одна подія в журналі, однаковий результат', async () => {
  const s = setup();
  const session = await s.practice.listen('song-1', TAB, {}, () => {});
  s.play('E4');
  const [a, b] = await Promise.all([session.stop(), session.stop()]);
  assert.equal(a, b);
  assert.equal(s.appends(), 1);
  assert.equal((await s.log()).length, 1);
  assert.equal(await session.stop(), a);
});

// Нова спроба без «Стоп» попередньої (Listen зупинив би її мовчки): попередня теж має потрапити в журнал.
test('Practice: нова спроба без «Стоп» — попередню записано, мікрофон один', async () => {
  const s = setup();
  await s.practice.listen('song-1', TAB, {}, () => {});
  s.play('E4');
  const second = await s.practice.listen('song-2', TAB, {}, () => {});
  assert.equal(s.active.size, 1);
  s.play('E4');
  s.play('F4');
  await second.stop();
  assert.deepEqual((await s.log()).map((e) => [e.songId, e.accuracy]), [
    ['song-1', 0.25],
    ['song-2', 0.5],
  ]);
});

test('Practice: два одночасні старти — обидві спроби по черзі, мікрофон один', async () => {
  const s = setup();
  const [first, second] = await Promise.all([s.practice.listen('a', TAB, {}, () => {}), s.practice.listen('b', TAB, {}, () => {})]);
  assert.notEqual(first, second);
  assert.equal(s.active.size, 1);
  await second.stop();
  assert.equal(s.active.size, 0);
});

test('Practice: збій журналу — підсумок спроби є, помилка в результаті, наступна спроба стартує', async () => {
  const s = setup({ failAppend: true });
  const session = await s.practice.listen('song-1', TAB, {}, () => {});
  s.play('E4');
  const result = await session.stop();
  assert.equal(result.journal, 'failed');
  assert.match(String(result.error), /диск повний/);
  assert.equal(result.summary.hits, 1);
  const next = await s.practice.listen('song-1', TAB, {}, () => {});
  await next.stop();
});

test('Practice: мікрофон не вимкнувся як слід — спробу однаково записано, помилку мікрофона отримує той, хто зупиняв', async () => {
  const s = setup({ failMicStop: true });
  const session = await s.practice.listen('song-1', TAB, {}, () => {});
  s.play('E4');
  await assert.rejects(session.stop(), /worklet не відповів/);
  assert.deepEqual((await s.log()).map((e) => e.accuracy), [0.25]);
});

// Перехід у «Журнал» посеред гри: <song-view> зупиняє спробу з disconnectedCallback без очікування, а екран
// журналу одразу читає. Без `settled` журнал прочитався б до запису (append тут іде з паузою) — `/code-review` M11.
test('Progress після stop() без очікування — щойно зупинену спробу видно в журналі', async () => {
  const s = setup();
  const session = await s.practice.listen('song-1', TAB, {}, () => {});
  s.play('E4');
  session.stop();
  const journal = await s.progress.journal();
  assert.equal(journal.attempts, 1);
});

// `/code-review` M11: такти в журналі — виділені, а не крайні очікувані події. Такт 3 — лише X (без висоти),
// тож очікуваних подій у ньому немає; виділено 2–3 — у журналі має бути 2–3, а не 2–2.
test('Practice: крайній виділений такт без нот з висотою — у журналі такти виділення', async () => {
  const s = setup();
  const tab = { ...TAB, bars: [...TAB.bars, { index: 3, events: [{ index: 0, notes: [{ string: 1, techniques: ['mute'] }] }] }] };
  const session = await s.practice.listen('song-1', /** @type {any} */ (tab), { fromBar: 2, toBar: 3 }, () => {});
  assert.deepEqual(session.expected.map((e) => e.bar), [2]);
  s.play('A4');
  await session.stop();
  const [event] = await s.log();
  assert.deepEqual([event.fromBar, event.toBar], [2, 3]);
});

// ── Темп і зациклення (M9, ADR-0027) ─────────────────────────────────────────────────────────────

test('Practice: метроном увесь прохід — bpmPercent темп метронома; темп змінили посеред — значення на кінець', async () => {
  const s = setup({ metronomeOn: true, percent: 60 });
  const session = await s.practice.listen('song-1', TAB, {}, () => {});
  s.play('E4');
  s.setMetronome({ percent: 70 });
  s.play('F4');
  s.setMetronome({ percent: 80 });
  await session.stop();
  assert.deepEqual((await s.log()).map((e) => e.bpmPercent), [80]);
  assert.equal(s.listeners(), 0); // після зупинки Practice відписався від метронома
});

test('Practice: метроном вимкнули посеред проходу (і знову ввімкнули) — bpmPercent null', async () => {
  const s = setup({ metronomeOn: true, percent: 60 });
  const session = await s.practice.listen('song-1', TAB, {}, () => {});
  s.play('E4');
  s.setMetronome({ running: false });
  s.setMetronome({ running: true });
  s.play('F4');
  await session.stop();
  assert.deepEqual((await s.log()).map((e) => e.bpmPercent), [null]);
});

test('Practice: зациклення — кожен завершений прохід окремою подією зі своїм темпом і тривалістю; «Стоп» — незавершений', async () => {
  const s = setup({ metronomeOn: true, percent: 50 });
  /** @type {[number, string][]} */
  const passes = [];
  const session = await s.practice.listen('song-1', TAB, {}, () => {}, { loop: true, onPass: (r, n) => passes.push([n, r.journal]) });
  s.wait(10_000);
  for (const n of ['E4', 'F4', 'G4', 'A4']) s.play(n); // прохід 1 на 50 %
  s.setMetronome({ running: false }); // прохід 2 почався з метрономом, далі без нього
  s.wait(20_000);
  for (const n of ['E4', 'F4', 'G4', 'A4']) s.play(n);
  s.setMetronome({ running: true, percent: 90 }); // прохід 3 — з початку з метрономом? ні: почався, коли метроном був вимкнений
  s.wait(5_000);
  s.play('E4');
  await session.stop();
  await s.practice.settled();
  assert.deepEqual(passes, [[1, 'saved'], [2, 'saved']]);
  assert.deepEqual((await s.log()).map((e) => [e.accuracy, e.bpmPercent, e.durationMs]), [
    [1, 50, 10_000],
    [1, null, 20_000],
    [0.25, null, 5_000],
  ]);
});

test('Practice: зациклення, прохід щойно завершено й одразу «Стоп» — рівно одна подія, без дубля порожнього проходу', async () => {
  const s = setup();
  const session = await s.practice.listen('song-1', TAB, {}, () => {}, { loop: true });
  for (const n of ['E4', 'F4', 'G4', 'A4']) s.play(n);
  const result = await session.stop();
  assert.equal(result.journal, 'empty');
  assert.equal((await s.log()).length, 1);
});

// Правило 11: запис проходу ще йде (append з паузою), а екран журналу вже читає. Якщо записи проходів
// не потрапляють у `pending`, Progress прочитав би журнал без цього проходу.
test('Progress під час запису проходу (без «Стоп») — прохід уже видно в журналі', async () => {
  const s = setup();
  const session = await s.practice.listen('song-1', TAB, {}, () => {}, { loop: true });
  for (const n of ['E4', 'F4', 'G4', 'A4']) s.play(n);
  const journal = await s.progress.journal();
  assert.equal(journal.attempts, 1);
  await session.stop();
});

// Правило 11: подія проходу, що завершився перед «Стоп», лягає в журнал раніше за подію зупинки,
// навіть якщо її запис повільніший (один ланцюжок записів на спробу).
test('Practice: записи проходу й зупинки — по черзі, у порядку проходів', async () => {
  // Запис проходу повільніший за запис зупинки: без спільного ланцюжка зупинка лягла б першою.
  const s = setup({ appendDelay: (n) => (n === 1 ? 30 : 1) });
  const session = await s.practice.listen('song-1', TAB, {}, () => {}, { loop: true });
  for (const n of ['E4', 'F4', 'G4', 'A4']) s.play(n);
  s.play('E4');
  s.play('B4'); // зайва
  await session.stop();
  assert.deepEqual((await s.log()).map((e) => e.id), ['e1', 'e2']);
  assert.deepEqual((await s.log()).map((e) => e.mistakes), [0, 1]);
});

// `/code-review` M9: виняток у колбеку проходу (UI) не стає необробленою відмовою промісу і не зупиняє запису.
test('Practice: onPass кинув виняток — прохід записано, необробленої відмови немає', async () => {
  const s = setup();
  /** @type {unknown[]} */
  const unhandled = [];
  const onUnhandled = (/** @type {unknown} */ e) => unhandled.push(e);
  process.on('unhandledRejection', onUnhandled);
  try {
    const session = await s.practice.listen('song-1', TAB, {}, () => {}, {
      loop: true,
      onPass: () => {
        throw new Error('UI зламався');
      },
    });
    for (const n of ['E4', 'F4', 'G4', 'A4']) s.play(n);
    await session.stop();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal((await s.log()).length, 1);
    assert.deepEqual(unhandled, []);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});
