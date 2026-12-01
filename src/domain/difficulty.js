// Складність табу 1–100 (spec.md, «Складність 1–100»; ADR-0017). Чисті функції, нічого не імпортують, крім моделі.
// Передумова: таб уже пройшов схему й інваріанти (ADR-0004, ADR-0013).
//
// Формула: кожен чинник дає сире значення → нормалізація min(сире / cap, 1) → рівень = round(100 × Σ wᵢ·fᵢ),
// обмежений 1…100. Межі `cap` і ваги — фіксовані константи (калібрування: docs/research/difficulty.md),
// тож рівень пісні не змінюється, коли в бібліотеку додають інші пісні.
//
// Ноти в дужках (`parenthesized`) не рахуються ніде: грати їх не обов'язково (ADR-0015),
// а здебільшого це продовження ліг, які не додають складності.

/** @typedef {import('./tab-schema.js').Tab} Tab */
/** @typedef {import('./tab-schema.js').Event} Event */
/** @typedef {import('./tab-schema.js').Note} Note */

/** Темп, якщо в табі його немає (у PDF «♩ = n» є не завжди). Результат тоді має `assumedTempo: true`. */
export const DEFAULT_TEMPO = 90;
/** Розмір, якщо в табі його немає (парсер PDF розміру не витягує; у M6 його вводять вручну). Результат тоді має `assumedTimeSignature: true`. */
export const DEFAULT_TIME_SIGNATURE = /** @type {[number, number]} */ ([4, 4]);
/** Перцентиль для розтяжок: одна незручна подія не визначає всю пісню. */
export const STRETCH_PERCENTILE = 0.9;

/** @typedef {'density'|'stretch'|'shifts'|'stringSkips'|'techniques'|'polyphony'} FactorId */
/** @typedef {Record<FactorId, number>} FactorValues */

/**
 * Ноти, які треба зіграти: без нот у дужках.
 * @param {Event} event
 * @returns {Note[]}
 */
const playedNotes = (event) => event.notes.filter((n) => !n.techniques.includes('parenthesized'));

/**
 * Лади, де стоїть ліва рука: без відкритих струн (0) і заглушених нот.
 * Натуральний флажолет (`harmonic`) лишається: лівою рукою торкаються струни над цим ладом,
 * тож рука переходить туди так само, як до притиснутої ноти (ADR-0017).
 * @param {Event} event
 * @returns {number[]}
 */
const frettedFrets = (event) =>
  playedNotes(event).flatMap((n) => (n.fret !== undefined && n.fret > 0 && !n.techniques.includes('mute') ? [n.fret] : []));

/**
 * Усі події табу в порядку на папері (ADR-0014), лише ті, де є що грати.
 * @param {Tab} tab
 * @returns {Event[]}
 */
const allEvents = (tab) => tab.bars.flatMap((bar) => bar.events).filter((e) => playedNotes(e).length > 0);

/** Такти, у яких є що грати (порожній такт — пауза, він не робить пісню легшою). */
const playedBars = (/** @type {Tab} */ tab) => tab.bars.filter((bar) => bar.events.some((e) => playedNotes(e).length > 0));

/** @param {number[]} xs */
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/**
 * Перцентиль методом найближчого рангу; для порожнього масиву 0.
 * @param {number[]} xs
 * @param {number} p 0…1
 */
export function percentile(xs, p) {
  if (!xs.length) return 0;
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
}

/**
 * Тривалість такту в секундах: чисельник × (4 / знаменник) чвертей, темп — у чвертях за хвилину
 * (так його пише Guitar Pro і в 6/8: такт 6/8 — 3 чверті).
 * @param {Tab} tab
 */
export function barSeconds(tab) {
  const [beats, unit] = tab.timeSignature ?? DEFAULT_TIME_SIGNATURE;
  return (beats * (4 / unit) * 60) / (tab.tempo ?? DEFAULT_TEMPO);
}

/**
 * Сусідні пари з послідовності.
 * @template T
 * @param {T[]} xs
 * @returns {[T, T][]}
 */
const pairs = (xs) => xs.slice(1).map((x, i) => /** @type {[T, T]} */ ([xs[i], x]));

/**
 * Чинники складності як дані (правило 5): `measure` — сире значення, `cap` — значення, з якого чинник = 1.
 * Межа — найбільше значення серед 12 пісень користувачки, округлене вгору до кроку 0,1 для часток і 0,5 для решти
 * (ADR-0017). Значення, кратне кроку, не змінюється, тож найскладніша за чинником пісня може дати рівно 1.
 * Відповідність правилу друкує `node tools/calibrate-difficulty.mjs` (docs/research/difficulty.md).
 * @type {ReadonlyArray<{ id: FactorId, unit: string, cap: number, measure: (tab: Tab) => number }>}
 */
export const FACTORS = Object.freeze([
  {
    // Нот за секунду в середньому по тактах.
    id: 'density',
    unit: 'нот/с',
    cap: 7.5,
    measure: (tab) => mean(playedBars(tab).map((bar) => bar.events.flatMap(playedNotes).length / barSeconds(tab))),
  },
  {
    // Розтяжка події: найбільша відстань між притиснутими ладами; 90-й перцентиль по подіях з ≥2 такими ладами.
    id: 'stretch',
    unit: 'ладів',
    cap: 3,
    measure: (tab) =>
      percentile(
        allEvents(tab)
          .map(frettedFrets)
          .filter((frets) => frets.length >= 2)
          .map((frets) => Math.max(...frets) - Math.min(...frets)),
        STRETCH_PERCENTILE,
      ),
  },
  {
    // Середній зсув середнього притиснутого ладу між сусідніми подіями; події лише з 0 і X пропускаються.
    id: 'shifts',
    unit: 'ладів',
    cap: 1.5,
    measure: (tab) =>
      mean(
        pairs(allEvents(tab).map(frettedFrets).filter((frets) => frets.length > 0)).map(([a, b]) =>
          Math.abs(mean(a) - mean(b)),
        ),
      ),
  },
  {
    // Частка пар сусідніх одиночних нот, між струнами яких є хоча б одна інша.
    id: 'stringSkips',
    unit: 'частка',
    cap: 0.8,
    measure: (tab) => {
      const singlePairs = pairs(allEvents(tab).map(playedNotes)).filter(([a, b]) => a.length === 1 && b.length === 1);
      return singlePairs.length
        ? singlePairs.filter(([[a], [b]]) => Math.abs(a.string - b.string) >= 2).length / singlePairs.length
        : 0;
    },
  },
  {
    // Прийомів на такт (без `parenthesized`).
    id: 'techniques',
    unit: 'на такт',
    cap: 1.5,
    measure: (tab) => {
      const bars = playedBars(tab);
      const count = bars.flatMap((bar) => bar.events.flatMap(playedNotes)).reduce((sum, n) => sum + n.techniques.length, 0);
      return bars.length ? count / bars.length : 0;
    },
  },
  {
    // Частка подій із ≥2 нотами, які треба зіграти.
    id: 'polyphony',
    unit: 'частка',
    cap: 0.8,
    measure: (tab) => {
      const events = allEvents(tab);
      return events.length ? events.filter((e) => playedNotes(e).length >= 2).length / events.length : 0;
    },
  },
]);

/**
 * Ваги чинників (невід'ємні, сума 1). Рівні: на 12 піснях підібрані ваги перенавчаються
 * (leave-one-out 25,3 бала проти 14,3 у рівних), див. docs/research/difficulty.md і ADR-0017.
 * @type {Readonly<FactorValues>}
 */
export const DEFAULT_WEIGHTS = Object.freeze({
  density: 1 / 6,
  stretch: 1 / 6,
  shifts: 1 / 6,
  stringSkips: 1 / 6,
  techniques: 1 / 6,
  polyphony: 1 / 6,
});

/**
 * Сирі значення чинників (до нормалізації).
 * @param {Tab} tab
 * @returns {FactorValues}
 */
export function measureFactors(tab) {
  return /** @type {FactorValues} */ (Object.fromEntries(FACTORS.map((f) => [f.id, f.measure(tab)])));
}

/**
 * Нормалізує сирі значення до 0…1.
 * @param {FactorValues} raw
 * @returns {FactorValues}
 */
export function normalizeFactors(raw) {
  return /** @type {FactorValues} */ (Object.fromEntries(FACTORS.map((f) => [f.id, Math.min(raw[f.id] / f.cap, 1)])));
}

/**
 * Рівень 1…100 із нормалізованих чинників і ваг.
 * @param {FactorValues} normalized
 * @param {Readonly<FactorValues>} [weights]
 */
export function levelOf(normalized, weights = DEFAULT_WEIGHTS) {
  const sum = FACTORS.reduce((acc, f) => acc + weights[f.id] * normalized[f.id], 0);
  return Math.min(100, Math.max(1, Math.round(100 * sum)));
}

/**
 * Складність табу.
 * @param {Tab} tab
 * @param {Readonly<FactorValues>} [weights]
 * @returns {{ level: number, raw: FactorValues, factors: FactorValues, assumedTempo: boolean, assumedTimeSignature: boolean }}
 */
export function computeDifficulty(tab, weights = DEFAULT_WEIGHTS) {
  const raw = measureFactors(tab);
  const factors = normalizeFactors(raw);
  return {
    level: levelOf(factors, weights),
    raw,
    factors,
    assumedTempo: tab.tempo === undefined,
    assumedTimeSignature: tab.timeSignature === undefined,
  };
}
