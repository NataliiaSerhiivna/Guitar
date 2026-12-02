// Читання анотацій GuitarSet 1.1.0 (Zenodo 3371780, CC BY 4.0) для П4: JAMS — звичайний JSON, без бібліотек.
// Чисті функції: на вході вже розібраний JSON і назва файлу, без файлової системи.
// Використовують tools/guitarset-eval.mjs і test/tools/guitarset.test.js. Опис набору і розподіл —
// docs/research/guitarset.md.

/**
 * Струна GuitarSet (`annotation_metadata.data_source`, "0" — найтовща E2, "5" — найтонша E4)
 * → номер струни застосунку (`Note.string`: 1 — найтонша, ADR-0016).
 * @param {string} dataSource
 */
export const stringFromDataSource = (dataSource) => 6 - Number(dataSource);

/**
 * Ноти, що починаються ближче за стільки мілісекунд одна від одної, — одна подія (акорд), як подія табу.
 * Зафіксовано до підрахунку статистики: удар по 6 струнах у ритмічній партії займає десятки мілісекунд.
 */
export const CHORD_ONSET_MS = 50;

/**
 * Розподіл за гітаристами, зафіксований до будь-яких прогонів детектора (docs/research/guitarset.md, розділ 2).
 * `tune` — на цій половині дозволено дивитися на помилки й обирати виправлення; `check` — прогони лише
 * для звіту «до/після», виправлення під неї не підбираються.
 * @type {Readonly<Record<'tune' | 'check', readonly string[]>>}
 */
export const SPLIT = Object.freeze({
  tune: Object.freeze(['00', '01', '02']),
  check: Object.freeze(['03', '04', '05']),
});

/** @param {string} player @returns {'tune' | 'check'} */
export function halfOf(player) {
  const half = /** @type {const} */ (['tune', 'check']).find((h) => SPLIT[h].includes(player));
  if (!half) throw new RangeError(`Гітарист ${player} не входить у розподіл SPLIT`);
  return half;
}

/** Назва файлу GuitarSet: `<гітарист>_<стиль><прогресія>-<темп>-<тональність>_<comp|solo>.jams`. */
const NAME = /^(\d{2})_([A-Za-z]+)(\d)-(\d+)-([A-G][b#]?)_(comp|solo)\.jams$/;

/**
 * @typedef {{ string: number, midi: number, t: number, dur: number }} GsNote
 *   `midi` — дробове MIDI з анотації (середня висота ноти), `t`/`dur` — секунди
 * @typedef {{ string: number, frames: number, voiced: number, points: { t: number, hz: number }[] }} GsContour
 *   кадри `pitch_contour` однієї струни; `points` — лише кадри з висотою, за часом (с)
 * @typedef {{ id: string, player: string, style: string, tempo: number, key: string, mode: 'comp' | 'solo',
 *   duration: number, notes: GsNote[], contours: GsContour[] }} GsExcerpt
 */

/**
 * JAMS одного фрагмента → ноти й опис контурів. Перевіряє все, на що спирається П4, і повертає всі помилки
 * разом (той самий принцип, що ADR-0004 для табів).
 * @param {string} fileName
 * @param {any} jams
 * @returns {{ ok: true, excerpt: GsExcerpt } | { ok: false, errors: string[] }}
 */
export function readJams(fileName, jams) {
  /** @type {string[]} */
  const errors = [];
  const m = NAME.exec(fileName);
  if (!m) errors.push(`${fileName}: назва не за схемою GuitarSet`);
  const annotations = Array.isArray(jams?.annotations) ? jams.annotations : [];
  if (!annotations.length) errors.push(`${fileName}: немає annotations`);
  const duration = jams?.file_metadata?.duration;
  if (typeof duration !== 'number') errors.push(`${fileName}: немає file_metadata.duration`);

  /** @type {GsNote[]} */
  const notes = [];
  /** @type {GsContour[]} */
  const contours = [];
  /** @type {Record<string, Set<number>>} */
  const seen = { note_midi: new Set(), pitch_contour: new Set() };
  for (const a of annotations) {
    if (!(a.namespace in seen)) continue;
    const string = stringFromDataSource(a.annotation_metadata?.data_source);
    if (!Number.isInteger(string) || string < 1 || string > 6) {
      errors.push(`${fileName}: ${a.namespace} з неправильною струною ${JSON.stringify(a.annotation_metadata?.data_source)}`);
      continue;
    }
    seen[a.namespace].add(string);
    READERS[a.namespace](a.data, string, { notes, contours, errors, where: `${fileName}: ${a.namespace}, струна ${string}` });
  }
  for (const ns of Object.keys(seen)) {
    if (seen[ns].size !== 6) errors.push(`${fileName}: ${ns} є для ${seen[ns].size} струн з 6`);
  }
  if (errors.length || !m) return { ok: false, errors };
  notes.sort((a, b) => a.t - b.t || b.string - a.string);
  return {
    ok: true,
    excerpt: {
      id: fileName.replace(/\.jams$/, ''), player: m[1], style: m[2], tempo: Number(m[4]), key: m[5],
      mode: /** @type {'comp' | 'solo'} */ (m[6]), duration, notes, contours,
    },
  };
}

/**
 * Читачі анотацій за простором імен JAMS.
 * @type {Readonly<Record<string, (data: any, string: number, out: { notes: GsNote[], contours: GsContour[], errors: string[], where: string }) => void>>}
 */
const READERS = Object.freeze({
  note_midi: (data, string, { notes, errors, where }) => {
    if (!Array.isArray(data)) return void errors.push(`${where}: data не масив`);
    for (const d of data) {
      if ([d?.time, d?.duration, d?.value].every((x) => typeof x === 'number' && Number.isFinite(x)) && d.duration > 0) {
        notes.push({ string, midi: d.value, t: d.time, dur: d.duration });
      } else errors.push(`${where}: неправильна нота ${JSON.stringify(d)}`);
    }
  },
  pitch_contour: (data, string, { contours, errors, where }) => {
    const values = data?.value;
    if (!Array.isArray(values) || !Array.isArray(data?.time) || values.length !== data.time.length) {
      return void errors.push(`${where}: time і value мають бути масивами однакової довжини`);
    }
    const points = values
      .map((v, i) => ({ t: data.time[i], hz: v?.frequency, voiced: v?.voiced === true }))
      .filter((p) => p.voiced && typeof p.hz === 'number' && p.hz > 0)
      .map(({ t, hz }) => ({ t, hz }))
      .sort((a, b) => a.t - b.t);
    contours.push({ string, frames: values.length, voiced: points.length, points });
  },
});

/**
 * Ноти → події: ноти, що починаються в межах `CHORD_ONSET_MS` від першої ноти події.
 * `clean` — одиночна нота, на початку якої не звучить жодна інша (для монофонічного детектора, ADR-0011).
 * @param {GsNote[]} notes відсортовані за часом (`readJams`)
 * @returns {{ t: number, notes: GsNote[], clean: boolean }[]}
 */
export function groupEvents(notes) {
  /** @type {{ t: number, notes: GsNote[], clean: boolean }[]} */
  const events = [];
  for (const n of notes) {
    const last = events.at(-1);
    if (last && 1000 * (n.t - last.t) <= CHORD_ONSET_MS) last.notes.push(n);
    else events.push({ t: n.t, notes: [n], clean: false });
  }
  for (const e of events) {
    const [n] = e.notes;
    e.clean = e.notes.length === 1 && !notes.some((o) => o !== n && o.t < n.t && o.t + o.dur > n.t);
  }
  return events;
}

/** 3-тя струна (G3 відкрита) — номер `Note.string` застосунку. */
export const G_STRING = 3;

/**
 * Підсумок для таблиці статистики: фрагменти, ноти, події (одиночні / акорди), чисті одиночні,
 * ноти на 3-й струні, кадри контурів.
 * @param {GsExcerpt[]} excerpts
 */
export function summarizeExcerpts(excerpts) {
  const events = excerpts.map((x) => groupEvents(x.notes));
  const all = events.flat();
  const notes = excerpts.flatMap((x) => x.notes);
  const gNotes = notes.filter((n) => n.string === G_STRING);
  const cleanG = all.filter((e) => e.clean && e.notes[0].string === G_STRING).length;
  return {
    excerpts: excerpts.length,
    seconds: excerpts.reduce((s, x) => s + x.duration, 0),
    notes: notes.length,
    single: all.filter((e) => e.notes.length === 1).length,
    chords: all.filter((e) => e.notes.length > 1).length,
    clean: all.filter((e) => e.clean).length,
    gNotes: gNotes.length,
    cleanG,
    contourFrames: excerpts.reduce((s, x) => s + x.contours.reduce((c, k) => c + k.frames, 0), 0),
    contourVoiced: excerpts.reduce((s, x) => s + x.contours.reduce((c, k) => c + k.voiced, 0), 0),
    withContours: excerpts.filter((x) => x.contours.length === 6 && x.contours.some((k) => k.frames > 0)).length,
  };
}

// ── Прогін «слухаю» (П4, крок 0) ───────────────────────────────────────────────────────────────────

/**
 * Фрагмент → очікувана послідовність у форматі `expectedSequence` (src/domain/listening.js) і опис кожної
 * події: акорд (≥ 2 нот, поза MVP — ADR-0011) і чи це одиночна нота на 3-й струні.
 * Висота — найближче ціле MIDI до анотації; такт — за темпом фрагмента в 4/4 (лише для звіту про зайві).
 * @param {GsExcerpt} excerpt
 * @returns {{ expected: import('../../src/domain/listening.js').ExpectedEvent[], meta: { chord: boolean, g: boolean }[] }}
 */
export function expectedFromExcerpt(excerpt) {
  const events = groupEvents(excerpt.notes);
  /** @type {Map<number, number>} */
  const perBar = new Map();
  const expected = events.map((e) => {
    const bar = 1 + Math.floor((e.t * excerpt.tempo) / 240);
    const event = perBar.get(bar) ?? 0;
    perBar.set(bar, event + 1);
    const required = [...new Set(e.notes.map((n) => Math.round(n.midi)))];
    return { bar, event, required, optional: [], polyphonic: required.length >= 2 };
  });
  const meta = events.map((e) => ({ chord: e.notes.length >= 2, g: e.notes.length === 1 && e.notes[0].string === G_STRING }));
  return { expected, meta };
}

/**
 * Підсумок спроби окремо за групами подій: усі одиночні, одиночні на 3-й струні, акорди.
 * @param {{ chord: boolean, g: boolean }[]} meta
 * @param {{ statuses: (string | null)[], octave: boolean[] }} attempt
 */
export function breakdown(meta, attempt) {
  /** @param {(m: { chord: boolean, g: boolean }) => boolean} p */
  const group = (p) => {
    const idx = meta.map((m, i) => i).filter((i) => p(meta[i]));
    return {
      events: idx.length,
      hits: idx.filter((i) => attempt.statuses[i] === 'hit').length,
      octave: idx.filter((i) => attempt.statuses[i] === 'hit' && attempt.octave[i]).length,
      skipped: idx.filter((i) => attempt.statuses[i] === 'skip').length,
    };
  };
  return { single: group((m) => !m.chord), g: group((m) => m.g), chord: group((m) => m.chord) };
}

/** Найближча точка контуру до `t` (с) не далі за `maxS`, або `null`. `points` — за часом. */
function nearest(/** @type {{ t: number, hz: number }[]} */ points, /** @type {number} */ t, /** @type {number} */ maxS) {
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].t < t) lo = mid + 1;
    else hi = mid;
  }
  const best = [points[lo - 1], points[lo]].filter(Boolean).sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))[0];
  return best && Math.abs(best.t - t) <= maxS ? best : null;
}

/**
 * Похибка кадру не більша за стільки центів від 0 (чи від ±1200, ±2400) — кадр «правильний» (чи «на октаву»).
 * Інакше — «інша помилка». 50 центів — межа найближчої ноти, як у `trackOnset`.
 */
export const OCTAVE_CENTS = 50;

/**
 * Кадри детектора проти еталонного контуру: для кожного кадру з висотою, де в момент центру вікна контур
 * є рівно на одній струні (монофонічний момент), — похибка в центах. Кадри, де звучить ≥ 2 струн
 * або жодна, не рахуються.
 * @param {{ t: number, pitch: { hz: number } | null }[]} frames `t` — кінець вікна, мс (`trackPitch`)
 * @param {GsContour[]} contours
 * @param {number} windowMs довжина вікна детектора, мс (центр = `t − windowMs / 2`)
 * @returns {{ string: number, cents: number }[]}
 */
export function centsAgainstContour(frames, contours, windowMs) {
  const maxS = 0.006; // крок контуру GuitarSet — 256 відліків при 44,1 кГц ≈ 5,8 мс
  /** @type {{ string: number, cents: number }[]} */
  const out = [];
  for (const { t, pitch } of frames) {
    if (!pitch) continue;
    const centre = (t - windowMs / 2) / 1000;
    const refs = contours.map((c) => ({ string: c.string, p: nearest(c.points, centre, maxS) })).filter((r) => r.p);
    if (refs.length !== 1) continue;
    const [{ string, p }] = refs;
    out.push({ string, cents: 1200 * Math.log2(pitch.hz / /** @type {{ hz: number }} */ (p).hz) });
  }
  return out;
}

/**
 * Похибки кадрів однієї групи → правильні (|центи| ≤ OCTAVE_CENTS), на октаву (±1, ±2 октави), інші;
 * медіана і 90-й перцентиль |центів| серед правильних.
 * @param {number[]} cents
 */
export function centsStats(cents) {
  const near = (/** @type {number} */ c, /** @type {number} */ k) => Math.abs(c - 1200 * k) <= OCTAVE_CENTS;
  const ok = cents.filter((c) => near(c, 0)).map(Math.abs).sort((a, b) => a - b);
  const octave = cents.filter((c) => [-2, -1, 1, 2].some((k) => near(c, k))).length;
  const q = (/** @type {number} */ p) => (ok.length ? ok[Math.min(ok.length - 1, Math.floor(p * ok.length))] : NaN);
  return { frames: cents.length, ok: ok.length, octave, other: cents.length - ok.length - octave, median: q(0.5), p90: q(0.9) };
}
