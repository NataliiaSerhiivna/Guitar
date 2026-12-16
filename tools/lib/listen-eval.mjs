// Оцінка режиму «слухаю» на записі (M10, docs/research/listening.md): ті самі доменні функції, що в застосунку
// (trackOnset, match, summarize), і штучні помилки для перевірки, що допуски не «зараховують усе».
// Використовують tools/match-wav.mjs і test/tools/listen-eval.test.js.
import { createAttempt, createOnsetState, match, summarize, trackOnset } from '../../src/domain/listening.js';

/**
 * Кадри запису (`trackPitch`) → початки нот, як у застосунку: кадри без висоти детектор не надсилає
 * (порт PitchStream), тож тут їх просто пропущено. Рівень `rms` передається, як у застосунку (П4, ADR-0030);
 * з доменом до П4 його немає, і `trackOnset` його не читає.
 * @param {{ t: number, pitch: { hz: number, rms?: number } | null }[]} frames
 * @param {{ a4: number } & import('../../src/domain/listening.js').ListenTolerances} tol
 */
export function onsetsFromFrames(frames, tol) {
  let state = createOnsetState();
  /** @type {{ midi: number, t: number }[]} */
  const onsets = [];
  for (const { t, pitch } of frames) {
    if (!pitch) continue;
    const r = trackOnset(state, { hz: pitch.hz, t, rms: pitch.rms }, tol);
    state = r.state;
    if (r.onset) onsets.push(r.onset);
  }
  return onsets;
}

/**
 * Спроба на послідовності початків: вердикт кожного і підсумок.
 * @param {import('../../src/domain/listening.js').ExpectedEvent[]} expected
 * @param {{ midi: number, t: number }[]} onsets
 * @param {import('../../src/domain/listening.js').ListenTolerances} tol
 * @param {{ createAttempt: typeof createAttempt, match: typeof match }} [impl] реалізація `match`: за замовчуванням —
 *   домен; відхилений варіант П5 передає свій знімок (tools/proto/resync-v1/eval.mjs)
 */
export function runAttempt(expected, onsets, tol, impl = { createAttempt, match }) {
  let attempt = impl.createAttempt(expected);
  const verdicts = onsets.map((onset) => {
    const r = impl.match(expected, attempt, onset.midi, tol);
    attempt = r.attempt;
    return r.verdict;
  });
  return { attempt, verdicts, summary: summarize(expected, attempt) };
}

/**
 * Штучні помилки на справжньому записі: для кожної обов'язкової події, влученої в чистій спробі,
 * звук, яким її влучено, (а) видаляється — «ноту не зіграно», (б) зсувається на півтон угору — «не той лад».
 * Звук — початок, що влучив, і початки одразу за ним із вердиктом `ringing`: детектор розбиває одну
 * зіграну ноту на частини, і без них «не зіграна» нота лишалася б у записі (research/listening.md, розділ 3). Помилку «знайдено», якщо ця подія в зміненій спробі не влучена.
 * `collateral` — скільки інших подій змінили стан (хибні тривоги навколо помилки), сумарно.
 * Подію поліфонічну (ADR-0011) може влучити друга нота акорду — тоді помилку не знайдено, і це чесний результат.
 * @param {import('../../src/domain/listening.js').ExpectedEvent[]} expected
 * @param {{ midi: number, t: number }[]} onsets
 * @param {import('../../src/domain/listening.js').ListenTolerances} tol
 * @param {{ fragments?: boolean, impl?: Parameters<typeof runAttempt>[3] }} [options] `fragments: false` — лише початок,
 *   що влучив (перше визначення, розділ 3 research: «не зіграна» нота лишалася в записі частинами; для відтворення
 *   старих цифр); `impl` — реалізація `match`, як у `runAttempt`
 */
export function mutationSensitivity(expected, onsets, tol, { fragments = true, impl } = {}) {
  const clean = runAttempt(expected, onsets, tol, impl);
  const targets = expected
    .map((e, i) => i)
    .filter((i) => expected[i].required.length && clean.attempt.statuses[i] === 'hit');
  /** @type {Record<'missing' | 'wrong', { found: number, collateral: number }>} */
  const result = { missing: { found: 0, collateral: 0 }, wrong: { found: 0, collateral: 0 } };
  /** @type {Record<'missing' | 'wrong', (o: { midi: number, t: number }) => { midi: number, t: number }[]>} */
  const MUTATIONS = { missing: () => [], wrong: (o) => [{ ...o, midi: o.midi + 1 }] };
  for (const i of targets) {
    /** @type {Set<number>} */
    const hitBy = new Set();
    clean.verdicts.forEach((v, k) => {
      if (v.kind !== 'hit' || v.event !== i) return;
      for (let j = k; j < onsets.length && (j === k || (fragments && clean.verdicts[j].kind === 'ringing')); j += 1) hitBy.add(j);
    });
    for (const [kind, mutate] of Object.entries(MUTATIONS)) {
      const mutated = onsets.flatMap((o, k) => (hitBy.has(k) ? mutate(o) : [o]));
      const { attempt } = runAttempt(expected, mutated, tol, impl);
      const key = /** @type {'missing' | 'wrong'} */ (kind);
      if (attempt.statuses[i] !== 'hit') result[key].found += 1;
      result[key].collateral += attempt.statuses.filter((s, j) => j !== i && s !== clean.attempt.statuses[j]).length;
    }
  }
  return { targets: targets.length, ...result };
}
