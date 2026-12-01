// ЗНІМОК першої версії tools/lib/listen-eval.mjs (перший прогін research/listening.md, розділ 2).
// Оцінка режиму «слухаю» на записі (M10, docs/research/listening.md): ті самі доменні функції, що в застосунку
// (trackOnset, match, summarize), і штучні помилки для перевірки, що допуски не «зараховують усе».
// Використовують tools/match-wav.mjs і test/tools/listen-eval.test.js.
import { createAttempt, createOnsetState, match, summarize, trackOnset } from './listening.js';

/**
 * Кадри запису (`trackPitch`) → початки нот, як у застосунку: кадри без висоти детектор не надсилає
 * (порт PitchStream), тож тут їх просто пропущено.
 * @param {{ t: number, pitch: { hz: number } | null }[]} frames
 * @param {{ a4: number } & import('./listening.js').ListenTolerances} tol
 */
export function onsetsFromFrames(frames, tol) {
  let state = createOnsetState();
  /** @type {{ midi: number, t: number }[]} */
  const onsets = [];
  for (const { t, pitch } of frames) {
    if (!pitch) continue;
    const r = trackOnset(state, { hz: pitch.hz, t }, tol);
    state = r.state;
    if (r.onset) onsets.push(r.onset);
  }
  return onsets;
}

/**
 * Спроба на послідовності початків: вердикт кожного і підсумок.
 * @param {import('./listening.js').ExpectedEvent[]} expected
 * @param {{ midi: number, t: number }[]} onsets
 * @param {import('./listening.js').ListenTolerances} tol
 */
export function runAttempt(expected, onsets, tol) {
  let attempt = createAttempt(expected);
  const verdicts = onsets.map((onset) => {
    const r = match(expected, attempt, onset.midi, tol);
    attempt = r.attempt;
    return r.verdict;
  });
  return { attempt, verdicts, summary: summarize(expected, attempt) };
}

/**
 * Штучні помилки на справжньому записі: для кожної обов'язкової події, влученої в чистій спробі,
 * початки, якими її влучено, (а) видаляються — «ноту не зіграно», (б) зсуваються на півтон угору —
 * «не той лад». Помилку «знайдено», якщо ця подія в зміненій спробі не влучена.
 * `collateral` — скільки інших подій змінили стан (хибні тривоги навколо помилки), сумарно.
 * Подію поліфонічну (ADR-0011) може влучити друга нота акорду — тоді помилку не знайдено, і це чесний результат.
 * @param {import('./listening.js').ExpectedEvent[]} expected
 * @param {{ midi: number, t: number }[]} onsets
 * @param {import('./listening.js').ListenTolerances} tol
 */
export function mutationSensitivity(expected, onsets, tol) {
  const clean = runAttempt(expected, onsets, tol);
  const targets = expected
    .map((e, i) => i)
    .filter((i) => expected[i].required.length && clean.attempt.statuses[i] === 'hit');
  /** @type {Record<'missing' | 'wrong', { found: number, collateral: number }>} */
  const result = { missing: { found: 0, collateral: 0 }, wrong: { found: 0, collateral: 0 } };
  /** @type {Record<'missing' | 'wrong', (o: { midi: number, t: number }) => { midi: number, t: number }[]>} */
  const MUTATIONS = { missing: () => [], wrong: (o) => [{ ...o, midi: o.midi + 1 }] };
  for (const i of targets) {
    const hitBy = new Set(clean.verdicts.flatMap((v, k) => (v.kind === 'hit' && v.event === i ? [k] : [])));
    for (const [kind, mutate] of Object.entries(MUTATIONS)) {
      const mutated = onsets.flatMap((o, k) => (hitBy.has(k) ? mutate(o) : [o]));
      const { attempt } = runAttempt(expected, mutated, tol);
      const key = /** @type {'missing' | 'wrong'} */ (kind);
      if (attempt.statuses[i] !== 'hit') result[key].found += 1;
      result[key].collateral += attempt.statuses.filter((s, j) => j !== i && s !== clean.attempt.statuses[j]).length;
    }
  }
  return { targets: targets.length, ...result };
}
