// Сервіс Metronome (M9, spec F7, F8; ADR-0007, ADR-0027): будильник → доменний `clicksDue` → кліки на годиннику
// аудіо. Нічого не записує. Темп = базовий (з табу) × відсоток 50–100; сітка й зміна темпу — у домені (metronome.js).
// Від темпу залежать лише кліки й `bpmPercent` у журналі (Practice підписується на зміни): перевірка нот іде
// за послідовністю (ADR-0006).
import { DEFAULT_TIME_SIGNATURE } from '../domain/difficulty.js';
import { baseTempo, clicksDue, createMetronome as createGrid, effectiveBpm, METRONOME_TIMING, retime, TEMPO_PERCENT } from '../domain/metronome.js';

/** Відсотки темпу для вибору в UI: 100, 95 … 50 (spec F8). UI не звертається до домену напряму. */
export const TEMPO_PERCENTS = Object.freeze(
  Array.from({ length: (TEMPO_PERCENT.max - TEMPO_PERCENT.min) / TEMPO_PERCENT.step + 1 }, (_, i) => TEMPO_PERCENT.max - i * TEMPO_PERCENT.step),
);

/**
 * Перший клік — трохи пізніше за «зараз», щоб і його заплановано наперед, а не в минуле.
 */
const START_LEAD_S = 0.05;

/**
 * Налаштування метронома: `baseBpm` — темп табу (або обраний користувачкою, якщо в табі його немає),
 * `percent` — сповільнення.
 * @typedef {{ baseBpm: number, percent: number, timeSignature: [number, number] }} MetronomeSettings
 */

/**
 * @typedef {{ running: boolean, percent: number, baseBpm: number, bpm: number }} MetronomeStatusView
 */

/**
 * Статистика запуску (для e2e і research): скільки кліків заплановано, скільки пропущено, найменший запас
 * `time − currentTime` у момент планування.
 * @typedef {{ clicks: number, skipped: number, minMarginS: number }} MetronomeStats
 */

/**
 * @param {{
 *   clock: import('../ports/metronome.js').AudioClock,
 *   waker: import('../ports/metronome.js').Waker,
 *   timing?: typeof METRONOME_TIMING,
 * }} deps
 */
export function createMetronome({ clock, waker, timing = METRONOME_TIMING }) {
  /** @type {MetronomeSettings} */
  let settings = { baseBpm: 90, percent: TEMPO_PERCENT.max, timeSignature: [...DEFAULT_TIME_SIGNATURE] };
  let running = false;
  /** @type {import('../domain/metronome.js').MetronomeState | null} */
  let grid = null;
  /** @type {(() => void) | null} */
  let cancel = null;
  /** @type {MetronomeStats} */
  let stats = { clicks: 0, skipped: 0, minMarginS: Infinity };
  /** @type {Set<(status: MetronomeStatusView) => void>} */
  const listeners = new Set();
  /**
   * Старти й зупинки по черзі (CLAUDE.md, правило 11): `resume` асинхронний, і без черги два одночасні
   * `start` обидва побачили б «не запущено» й завели два цикли планування — подвійні кліки.
   * @type {Promise<void>}
   */
  let queue = Promise.resolve();

  const bpm = () => effectiveBpm(settings.baseBpm, settings.percent);
  /** @returns {MetronomeStatusView} */
  const status = () => ({ running, percent: settings.percent, baseBpm: settings.baseBpm, bpm: bpm() });
  const notify = () => {
    const s = status();
    for (const fn of listeners) fn(s);
  };

  function tick() {
    if (!grid) return;
    const now = clock.currentTime();
    const due = clicksDue(grid, now, timing.horizonS);
    grid = due.state;
    stats.skipped += due.skipped;
    for (const c of due.clicks) {
      stats.clicks += 1;
      stats.minMarginS = Math.min(stats.minMarginS, c.time - now);
      clock.click(c.time, c.accent);
    }
  }

  /** @param {() => Promise<void> | void} step */
  const enqueue = (step) => {
    const next = queue.then(step);
    // Збій (наприклад, браузер не дав звук) не блокує наступних кроків.
    queue = next.catch(() => {});
    return next;
  };

  /**
   * Нові налаштування. Під час гри — з наступного ще не запланованого кліку (домен `retime`).
   * Неприпустимий відсоток чи темп — `RangeError`, налаштування не змінюються.
   * @param {Partial<MetronomeSettings>} next
   */
  function configure(next) {
    const merged = { ...settings, ...next };
    effectiveBpm(merged.baseBpm, merged.percent);
    const changed = merged.baseBpm !== settings.baseBpm || merged.percent !== settings.percent || merged.timeSignature.join('/') !== settings.timeSignature.join('/');
    settings = merged;
    if (!changed) return;
    if (grid) grid = retime(grid, bpm(), settings.timeSignature);
    notify();
  }

  return {
    status,

    /**
     * Підписка на зміни (увімкнено, вимкнено, новий темп). Повертає функцію відписки.
     * @param {(status: MetronomeStatusView) => void} fn
     */
    subscribe(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },

    configure,

    /**
     * Базовий темп і розмір з табу (без темпу в табі — типовий, `assumed`). Відсоток лишається тим самим.
     * @param {Pick<import('../domain/tab-schema.js').Tab, 'tempo' | 'timeSignature'>} tab
     */
    useTab(tab) {
      const base = baseTempo(tab);
      configure({ baseBpm: base.bpm, timeSignature: tab.timeSignature ?? [...DEFAULT_TIME_SIGNATURE] });
      return base;
    },

    /** Вмикає метроном (повторний виклик під час гри нічого не робить). */
    start: () =>
      enqueue(async () => {
        if (running) return;
        await clock.resume();
        grid = createGrid({ startAt: clock.currentTime() + START_LEAD_S, bpm: bpm(), timeSignature: settings.timeSignature });
        stats = { clicks: 0, skipped: 0, minMarginS: Infinity };
        running = true;
        cancel = waker.every(timing.wakeMs, tick);
        tick();
        notify();
      }),

    /** Вимикає метроном і прибирає вже заплановані кліки. */
    stop: () =>
      enqueue(() => {
        if (!running) return;
        cancel?.();
        cancel = null;
        grid = null;
        running = false;
        clock.silence();
        notify();
      }),

    /** @returns {MetronomeStats} */
    stats: () => ({ ...stats }),
  };
}

/** @typedef {ReturnType<typeof createMetronome>} Metronome */
