// Контраст кольорів за WCAG 2.2 (відносна яскравість, ratio = (L1 + 0.05) / (L2 + 0.05)).
// Кольори беруться з src/ui/styles/tokens.css, тож таблиця завжди відповідає справжнім змінним (ADR-0020).
// Друк таблиці: `node tools/contrast.mjs`; перевірка порогів: test/tools/contrast.test.js.

/** Пороги WCAG AA. */
export const AA = Object.freeze({ text: 4.5, large: 3, ui: 3 });

/**
 * Пари «передній план / тло», які реально трапляються в UI, і поріг для кожної.
 * `text` — звичайний текст, `ui` — межі полів і кільце фокусу (WCAG 1.4.11),
 * `none` — неактивні елементи (WCAG 1.4.3 їх не вимагає; рахуємо, щоб бачити цифру).
 * @type {ReadonlyArray<{ fg: string, bg: string, kind: 'text' | 'ui' | 'none', where: string }>}
 */
export const PAIRS = Object.freeze([
  { fg: '--color-text', bg: '--color-bg', kind: 'text', where: 'основний текст на тлі сторінки' },
  { fg: '--color-text', bg: '--color-sidebar', kind: 'text', where: 'назва в бічній навігації' },
  { fg: '--color-text', bg: '--color-surface', kind: 'text', where: 'текст у картці, рядки таблиці' },
  { fg: '--color-text', bg: '--color-surface-raised', kind: 'text', where: 'текст у полі, кнопці, рядку під курсором' },
  { fg: '--color-text', bg: '--color-surface-hover', kind: 'text', where: 'кнопка під курсором' },
  { fg: '--color-text', bg: '--color-accent-soft', kind: 'text', where: 'пункт меню під курсором; лади у виділеному такті' },
  { fg: '--color-text-muted', bg: '--color-bg', kind: 'text', where: 'хід роботи («Розбираю файл…») на тлі сторінки' },
  { fg: '--color-text-muted', bg: '--color-sidebar', kind: 'text', where: 'неактивний пункт меню (не вибраний)' },
  { fg: '--color-text-muted', bg: '--color-surface', kind: 'text', where: 'підписи полів, заголовки колонок; номер такту, лінії струн і риски в табі' },
  { fg: '--color-text-muted', bg: '--color-surface-raised', kind: 'text', where: 'приклади помилок, placeholder' },
  { fg: '--color-accent-text', bg: '--color-accent', kind: 'text', where: 'головна кнопка, активний пункт меню' },
  { fg: '--color-accent-text', bg: '--color-accent-hover', kind: 'text', where: 'головна кнопка під курсором' },
  { fg: '--color-accent-strong', bg: '--color-surface', kind: 'text', where: 'рівень пісні в таблиці; назва-посилання; позначка такту з нотаткою' },
  { fg: '--color-accent-strong', bg: '--color-surface-raised', kind: 'text', where: 'рівень у рядку під курсором' },
  { fg: '--color-danger', bg: '--color-danger-soft', kind: 'text', where: 'повідомлення про помилку' },
  { fg: '--color-danger', bg: '--color-surface', kind: 'text', where: 'заголовок «Помилки» в картці' },
  { fg: '--color-warning', bg: '--color-warning-soft', kind: 'text', where: 'попередження' },
  { fg: '--color-warning', bg: '--color-surface', kind: 'text', where: 'заголовок «Попередження» в картці; тюнер: нота розстроєна' },
  { fg: '--color-success', bg: '--color-surface', kind: 'text', where: 'тюнер: нота налаштована' },
  { fg: '--color-text-muted', bg: '--color-accent-soft', kind: 'text', where: 'номер, позначки прийомів і лінії струн у виділеному такті' },
  { fg: '--color-accent-strong', bg: '--color-accent-soft', kind: 'ui', where: 'межа виділеного такту' },
  { fg: '--color-border-control', bg: '--color-surface', kind: 'ui', where: 'межа поля в картці' },
  { fg: '--color-border-control', bg: '--color-bg', kind: 'ui', where: 'межа кнопки на тлі сторінки' },
  { fg: '--color-danger-border', bg: '--color-surface-raised', kind: 'ui', where: 'межа поля з помилкою' },
  { fg: '--color-focus', bg: '--color-bg', kind: 'ui', where: 'кільце фокусу на тлі' },
  { fg: '--color-focus', bg: '--color-sidebar', kind: 'ui', where: 'кільце фокусу в навігації' },
  { fg: '--color-focus', bg: '--color-surface', kind: 'ui', where: 'кільце фокусу в картці' },
  { fg: '--color-accent', bg: '--color-sidebar', kind: 'ui', where: 'активна пігулка на тлі навігації' },
  { fg: '--color-disabled-text', bg: '--color-sidebar', kind: 'none', where: 'неготовий пункт меню' },
  { fg: '--color-disabled-text', bg: '--color-disabled-bg', kind: 'none', where: 'неактивна кнопка' },
]);

/**
 * Змінні-кольори з тексту CSS: `--name: #rrggbb;` (лише hex — так домовлено в tokens.css).
 * @param {string} css
 * @returns {Map<string, string>}
 */
export function parseColorTokens(css) {
  const tokens = new Map();
  for (const [, name, hex] of css.matchAll(/(--[\w-]+)\s*:\s*(#[0-9a-f]{3}|#[0-9a-f]{6})\s*;/gi)) tokens.set(name, hex);
  return tokens;
}

/** @param {string} hex `#rgb` або `#rrggbb` */
function channels(hex) {
  const h = hex.slice(1);
  const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
}

/** Відносна яскравість sRGB (WCAG 2.2). @param {string} hex */
export function luminance(hex) {
  const [r, g, b] = channels(hex).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** @param {string} a @param {string} b */
export function contrastRatio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Рахує контраст для всіх пар. Пара з невідомою змінною — помилка, а не пропуск:
 * перейменування токена не має тихо вимикати перевірку.
 * @param {Map<string, string>} tokens
 */
export function checkPairs(tokens, pairs = PAIRS) {
  return pairs.map((pair) => {
    const fg = tokens.get(pair.fg);
    const bg = tokens.get(pair.bg);
    if (!fg || !bg) throw new Error(`немає кольору для пари ${pair.fg} / ${pair.bg}`);
    const ratio = contrastRatio(fg, bg);
    const min = pair.kind === 'none' ? 0 : AA[pair.kind];
    return { ...pair, ratio, min, ok: ratio >= min };
  });
}
