// Сервіс Metronome (M9, ADR-0007, ADR-0027) у Node: годинник аудіо й будильник — підробки, якими керує тест.
// Головне — тест дрейфу: хвилина кліків при будильнику, що спрацьовує із запізненням (модель джитера таймера,
// а не виміряний джитер — його міряє e2e/metronome.spec.js у Chrome). Кожен клік має стояти на сітці
// t0 + n·T незалежно від того, коли прокинувся таймер.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMetronome } from '../../src/app/metronome.js';
import { beatSeconds, METRONOME_TIMING } from '../../src/domain/metronome.js';

/** Детермінований генератор 0…1 (mulberry32), щоб «випадковий» джитер був однаковим у кожному прогоні. @param {number} seed */
function random(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Підроблені годинник і будильник. `runFor(seconds, delayOf)` крутить віртуальний час: будильник
 * спрацьовує через `wakeMs + delayOf(i)` мс після попереднього пробудження.
 */
function fakeAudio() {
  let now = 0;
  /** @type {{ time: number, accent: boolean, at: number }[]} */
  const clicks = [];
  /** @type {Set<() => void>} */
  const wakers = new Set();
  let resumes = 0;
  let silenced = 0;
  return {
    clicks,
    wakers,
    get resumes() {
      return resumes;
    },
    get silenced() {
      return silenced;
    },
    /** @type {import('../../src/ports/metronome.js').AudioClock} */
    clock: {
      currentTime: () => now,
      click: (time, accent) => void clicks.push({ time, accent, at: now }),
      async resume() {
        resumes += 1;
        await new Promise((r) => setTimeout(r, 5));
      },
      silence: () => void (silenced += 1),
    },
    /** @type {import('../../src/ports/metronome.js').Waker} */
    waker: {
      every(_ms, fn) {
        wakers.add(fn);
        return () => void wakers.delete(fn);
      },
    },
    /** @param {number} seconds @param {(i: number) => number} delayMs запізнення i-го пробудження */
    runFor(seconds, delayMs) {
      const end = now + seconds;
      for (let i = 0; now < end; i += 1) {
        now += (METRONOME_TIMING.wakeMs + delayMs(i)) / 1000;
        for (const fn of wakers) fn();
      }
    },
  };
}

/** Найбільше відхилення кліків від сітки t0 + n·T (с) і кількість кліків. @param {{ time: number }[]} clicks @param {number} beat */
function gridError(clicks, beat) {
  const t0 = clicks[0].time;
  return Math.max(...clicks.map((c, n) => Math.abs(c.time - (t0 + n * beat))));
}

test('дрейф за хвилину: 100 BPM, будильник запізнюється на 0–70 мс (модель) — кожен клік на сітці, 100 кліків, жоден не в минулому', async () => {
  const audio = fakeAudio();
  const metronome = createMetronome({ clock: audio.clock, waker: audio.waker });
  metronome.configure({ baseBpm: 100, percent: 100 });
  await metronome.start();
  const rnd = random(7);
  // Пробудження раз на 25–95 мс — коротше за вікно 100 мс, тож пропусків бути не може.
  audio.runFor(60, () => rnd() * 70);
  const inMinute = audio.clicks.filter((c) => c.time < audio.clicks[0].time + 60);
  assert.equal(inMinute.length, 100);
  assert.ok(gridError(audio.clicks, beatSeconds(100)) < 1e-9, `відхилення ${gridError(audio.clicks, beatSeconds(100))} с`);
  // Запас «час кліку − зараз» у момент планування: ≥ 0 — кожен клік заплановано наперед.
  assert.ok(audio.clicks.every((c) => c.time >= c.at), 'клік заплановано в минуле');
  assert.deepEqual({ ...metronome.stats(), minMarginS: undefined }, { clicks: audio.clicks.length, skipped: 0, minMarginS: undefined });
  assert.ok(metronome.stats().minMarginS >= 0);
});

test('дрейф за хвилину: 50 % від 86 (43 BPM), джитер 0–70 мс — кліки на сітці 60/43 с', async () => {
  const audio = fakeAudio();
  const metronome = createMetronome({ clock: audio.clock, waker: audio.waker });
  metronome.configure({ baseBpm: 86, percent: 50 });
  await metronome.start();
  const rnd = random(11);
  audio.runFor(60, () => rnd() * 70);
  assert.ok(gridError(audio.clicks, 60 / 43) < 1e-9);
  assert.equal(audio.clicks.filter((c) => c.time < audio.clicks[0].time + 60).length, 43);
});

test('будильник проспав секунду (фонова вкладка) — пропущені кліки не грають пачкою, наступні на сітці', async () => {
  const audio = fakeAudio();
  const metronome = createMetronome({ clock: audio.clock, waker: audio.waker });
  metronome.configure({ baseBpm: 120, percent: 100 });
  await metronome.start();
  audio.runFor(10, (i) => (i === 100 ? 1000 : 0));
  const { skipped } = metronome.stats();
  assert.ok(skipped >= 1 && skipped <= 2, `пропущено ${skipped}`);
  // Кожен клік — на сітці t0 + n·0,5 (номери з пропуском, але сітка та сама).
  const t0 = audio.clicks[0].time;
  assert.ok(audio.clicks.every((c) => Math.abs((c.time - t0) / 0.5 - Math.round((c.time - t0) / 0.5)) < 1e-9));
  // Після паузи — жодних двох кліків ближче за долю (пачки немає).
  const gaps = audio.clicks.slice(1).map((c, i) => c.time - audio.clicks[i].time);
  assert.ok(Math.min(...gaps) > 0.5 - 1e-9);
  assert.ok(audio.clicks.every((c) => c.time >= c.at));
});

test('зміна темпу під час гри — з наступного кліку, без стрибка назад; статус і підписники бачать новий темп', async () => {
  const audio = fakeAudio();
  const metronome = createMetronome({ clock: audio.clock, waker: audio.waker });
  /** @type {number[]} */
  const seen = [];
  metronome.subscribe((s) => seen.push(s.percent));
  metronome.configure({ baseBpm: 120, percent: 100 });
  await metronome.start();
  audio.runFor(2, () => 0);
  const before = audio.clicks.length;
  metronome.configure({ percent: 50 });
  audio.runFor(4, () => 0);
  const gaps = audio.clicks.slice(before).map((c, i) => c.time - audio.clicks[before - 1 + i].time);
  assert.ok(Math.abs(gaps[0] - 0.5) < 1e-9, 'вже запланований клік лишився на старій сітці');
  assert.ok(gaps.slice(1).every((g) => Math.abs(g - 1) < 1e-9));
  assert.deepEqual(seen, [100, 100, 50]);
  assert.equal(metronome.status().bpm, 60);
  assert.throws(() => metronome.configure({ percent: 30 }), RangeError);
  assert.equal(metronome.status().percent, 50);
});

test('stop: будильник скасовано, заплановані кліки прибрано; повторний stop нічого не робить', async () => {
  const audio = fakeAudio();
  const metronome = createMetronome({ clock: audio.clock, waker: audio.waker });
  await metronome.start();
  await Promise.all([metronome.stop(), metronome.stop()]);
  assert.equal(audio.wakers.size, 0);
  assert.equal(audio.silenced, 1);
  assert.equal(metronome.status().running, false);
});

// CLAUDE.md, правило 11. `resume` асинхронний: без черги обидва start побачили б «не запущено»
// і завели б два будильники — кожен клік звучав би двічі.
test('два одночасні start — один будильник; start і stop одночасно — по черзі, у кінці вимкнено', async () => {
  const audio = fakeAudio();
  const metronome = createMetronome({ clock: audio.clock, waker: audio.waker });
  await Promise.all([metronome.start(), metronome.start()]);
  assert.equal(audio.wakers.size, 1);
  audio.runFor(1, () => 0);
  const times = audio.clicks.map((c) => c.time);
  assert.equal(new Set(times).size, times.length, 'подвійні кліки');
  await Promise.all([metronome.stop(), metronome.start(), metronome.stop()]);
  assert.equal(audio.wakers.size, 0);
  assert.equal(metronome.status().running, false);
});

test('браузер не дав звук (resume відхилено) — метроном не запущено, наступний start працює', async () => {
  const audio = fakeAudio();
  let fail = true;
  const clock = { ...audio.clock, resume: async () => (fail ? Promise.reject(new Error('NotAllowedError')) : undefined) };
  const metronome = createMetronome({ clock, waker: audio.waker });
  await assert.rejects(metronome.start(), /NotAllowedError/);
  assert.equal(metronome.status().running, false);
  fail = false;
  await metronome.start();
  assert.equal(metronome.status().running, true);
});
