// YIN — визначення основної частоти одиночного звуку (de Cheveigné, Kawahara, 2002). Чиста функція:
// у браузері її викликає AudioWorklet (ADR-0005), у Node — тести на синусоїдах і WAV (ADR-0021).
//
// Кроки алгоритму (номери — як у статті):
// 2. різницева функція d(τ) = Σ (x[j] − x[j+τ])² — наскільки сигнал не схожий на себе, зсунутий на τ;
// 3. нормалізація на середнє d'(τ) = d(τ) · τ / Σ_{k≤τ} d(k) — прибирає хибний мінімум біля τ = 0;
// 4. перше τ, де d' нижче порога, а далі — до локального мінімуму (найменший період, тобто не октава нижче);
// 5. параболічна інтерполяція навколо мінімуму — період з точністю до частки відліку.

/**
 * Межі за замовчуванням.
 * - `minHz` 60: найнижча нота, яку слухає застосунок, — D2 (73,4 Гц, Drop D); 60 Гц — на ~3,5 півтона
 *   нижче, із запасом на розстроєну струну;
 * - `maxHz` 1600: вище F#6 (1480 Гц) — найвищий флажолет у табах користувачки (`2 <26>` на 1-й струні);
 * - `threshold` 0.15: поріг d' зі статті (0.1–0.15); вище — більше хибних «нот» на шумі;
 * - `minRms` 0.01: тихіше (≈ −40 дБ від повної шкали) — тиша, а не нота.
 */
export const YIN_DEFAULTS = Object.freeze({ minHz: 60, maxHz: 1600, threshold: 0.15, minRms: 0.01 });

/**
 * Скільки відліків потрібно, щоб розпізнати `minHz` на цій частоті дискретизації: два найдовші періоди
 * (YIN шукає τ до половини вікна).
 * @param {number} sampleRate
 * @param {number} [minHz]
 */
export const yinWindowSize = (sampleRate, minHz = YIN_DEFAULTS.minHz) => 2 * Math.ceil(sampleRate / minHz);

/**
 * Кадрування потоку для застосунку: вікно — найменший степінь двійки, що вміщає `yinWindowSize`
 * (48 кГц → 2048, 96 кГц → 4096), крок — половина вікна, ≈ 21 мс за будь-якої частоти
 * (ADR-0005: кожні ~10–20 мс). Частоту дискретизації задає пристрій (AudioContext бере частоту
 * звукової карти), тож вікно не може бути сталим: 2048 при 96 кГц не бачить нічого нижче 94 Гц.
 * Ті самі числа беруть AudioWorklet і `tools/pitch-wav.mjs`, тож цифри дослідження — про той самий детектор.
 * @param {number} sampleRate
 * @returns {{ window: number, hop: number }}
 */
export function yinFrame(sampleRate) {
  const window = 2 ** Math.ceil(Math.log2(yinWindowSize(sampleRate)));
  return { window, hop: window / 2 };
}

/**
 * Основна частота звуку у вікні або `null` (тиша, шум, звук поза межами).
 * `confidence` = 1 − d'(τ): 1 — ідеально періодичний сигнал, ближче до 1 − `threshold` — сумнівний.
 * `rms` — рівень вікна (середньоквадратичне відліків, 0…1): за ним `trackOnset` і тюнер відрізняють нову
 * атаку від згасання тієї самої ноти (ADR-0030). Рахується однаково для порога тиші і для події.
 * @param {ArrayLike<number>} samples відліки −1…1
 * @param {number} sampleRate Гц
 * @param {Partial<typeof YIN_DEFAULTS>} [options]
 * @returns {{ hz: number, confidence: number, rms: number } | null}
 */
export function detectPitch(samples, sampleRate, options = {}) {
  const { minHz, maxHz, threshold, minRms } = { ...YIN_DEFAULTS, ...options };
  const n = samples.length;
  const tauMin = Math.max(2, Math.floor(sampleRate / maxHz));
  const tauMax = Math.min(Math.ceil(sampleRate / minHz), Math.floor(n / 2));
  if (tauMax <= tauMin + 1) return null;

  let energy = 0;
  for (let i = 0; i < n; i += 1) energy += samples[i] * samples[i];
  const rms = Math.sqrt(energy / n);
  if (rms < minRms) return null;

  // Крок 2: різницева функція на вікні довжиною n − tauMax (однаковій для всіх τ).
  const width = n - tauMax;
  const diff = new Float64Array(tauMax + 1);
  for (let tau = 1; tau <= tauMax; tau += 1) {
    let sum = 0;
    for (let j = 0; j < width; j += 1) {
      const delta = samples[j] - samples[j + tau];
      sum += delta * delta;
    }
    diff[tau] = sum;
  }

  // Крок 3: нормалізація на середнє.
  const cmnd = new Float64Array(tauMax + 1);
  cmnd[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= tauMax; tau += 1) {
    running += diff[tau];
    cmnd[tau] = running === 0 ? 1 : (diff[tau] * tau) / running;
  }

  // Крок 4: перше τ під порогом, потім униз до локального мінімуму.
  let tau = tauMin;
  while (tau <= tauMax && cmnd[tau] >= threshold) tau += 1;
  if (tau > tauMax) return null;
  while (tau + 1 <= tauMax && cmnd[tau + 1] < cmnd[tau]) tau += 1;

  // Крок 5: парабола через три точки навколо мінімуму.
  let period = tau;
  if (tau > 1 && tau < tauMax) {
    const [a, b, c] = [cmnd[tau - 1], cmnd[tau], cmnd[tau + 1]];
    const denominator = a - 2 * b + c;
    if (denominator > 0) period = tau + (a - c) / (2 * denominator);
  }
  const hz = sampleRate / period;
  if (hz < minHz || hz > maxHz) return null;
  return { hz, confidence: Math.max(0, Math.min(1, 1 - cmnd[tau])), rms };
}
