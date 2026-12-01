// П2 (ADR-0020): кольори й розміри в UI є лише в src/ui/styles/tokens.css.
// Будь-який інший файл UI (CSS, JS компонентів, src/main.js, index.html) бере їх через var(--…).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const UI = join(ROOT, 'src', 'ui');
const TOKENS = join(UI, 'styles', 'tokens.css');

const NAMED_COLORS = 'white|black|red|green|blue|gray|grey|purple|violet|orange|yellow|pink|brown|silver|gold|navy|teal|cyan|magenta|lime|maroon|olive|indigo';

/**
 * Що вважаємо «зашитим» значенням у тексті стилів. Відсотки, fr, 0 і безрозмірні числа (flex, line-height) дозволені.
 * Іменований колір шукаємо будь-де у значенні властивості (`border: … solid red`), а не лише одразу після двокрапки.
 */
const VALUE_LITERALS = {
  'колір hex': /#[0-9a-f]{3,8}\b(?![-\w])/gi,
  'колір функцією': /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-mix)\(/gi,
  'іменований колір': new RegExp(`:[^;{}]*?\\b(?:${NAMED_COLORS})\\b`, 'gi'),
  розмір: /(?<![\w-])\d*\.?\d+(?:px|rem|em|vh|vw|dvh|svh|lvh|vmin|vmax|pt|ch|ex|ms|s)\b/gi,
};
/** Inline-стиль у коді JS: el.style…, властивість { style: … } у h(); `list-style:` у CSS — не воно. */
const INLINE_STYLE_JS = /\.style\b|[{,]\s*style\s*:/g;
/** Атрибут style="…" у HTML. */
const INLINE_STYLE_HTML = /(?<![\w-])style\s*=/g;

/**
 * Ділить JS на код без коментарів і вміст рядкових літералів ('…', "…", `…`).
 * Значення стилів у JS можуть бути лише в рядках, тож кольори й розміри шукаємо там,
 * а не в коді: інакше приватне поле `#add` чи `this.#face` виглядало б як hex-колір.
 * Регулярних виразів-літералів у src/ui немає; якщо з'являться — сканер треба доповнити.
 * @param {string} text
 */
function splitJs(text) {
  let code = '';
  /** @type {string[]} */
  const strings = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (c === '/' && next === '/') {
      const end = text.indexOf('\n', i);
      i = end < 0 ? text.length : end;
    } else if (c === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      let value = '';
      while (j < text.length && text[j] !== c) {
        if (text[j] === '\\') {
          value += text[j + 1] ?? '';
          j += 2;
        } else value += text[j++];
      }
      strings.push(value);
      code += '""';
      i = j + 1;
    } else {
      code += c;
      i += 1;
    }
  }
  return { code, strings };
}

/** @param {string} text @param {Record<string, RegExp>} rules */
const scan = (text, rules) => Object.entries(rules).flatMap(([kind, re]) => [...text.matchAll(re)].map((m) => `${kind}: ${m[0].trim()}`));

/**
 * Таблиця «розширення → як перевіряти» (правило 5 CLAUDE.md). У CSS немає `//`-коментарів,
 * тож `url(//…)` не обрізає рядок.
 * @type {Record<string, (text: string) => string[]>}
 */
const CHECKERS = {
  css: (text) => scan(text.replace(/\/\*[\s\S]*?\*\//g, ''), VALUE_LITERALS),
  html: (text) => {
    const markup = text.replace(/<!--[\s\S]*?-->/g, '');
    return scan(markup, { ...VALUE_LITERALS, 'inline-стиль': INLINE_STYLE_HTML });
  },
  js: (text) => {
    const { code, strings } = splitJs(text);
    return [...scan(code, { 'inline-стиль': INLINE_STYLE_JS }), ...scan(strings.join('\n'), { ...VALUE_LITERALS, 'inline-стиль': INLINE_STYLE_HTML })];
  },
};

/** @param {string} file @param {string} text */
const findLiterals = (file, text) => CHECKERS[/** @type {string} */ (file.split('.').pop())](text);

/** @param {string} dir @returns {string[]} */
const files = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : /\.(css|js)$/.test(e.name) ? [join(dir, e.name)] : [],
  );

test('файли UI поза tokens.css не містять кольорів і розмірів', () => {
  const targets = [...files(UI).filter((f) => f !== TOKENS), join(ROOT, 'src', 'main.js'), join(ROOT, 'index.html')];
  assert.ok(targets.some((f) => f.endsWith('app.css')), 'app.css має бути серед перевірених файлів');
  const found = targets.flatMap((f) => findLiterals(f, readFileSync(f, 'utf8')).map((hit) => `${relative(ROOT, f)} — ${hit}`));
  assert.deepEqual(found, []);
});

/** @param {string[]} hits */
const kinds = (hits) => hits.map((s) => s.split(':')[0]).sort();

test('CSS: ловить hex, rgb(), іменований колір будь-де у значенні, px і s; url(//…) не ховає решту рядка', () => {
  const bad = `.a { color: #7c3aed; padding: 12px; background: rgb(0 0 0); border: var(--border-width) solid red; transition: all 0.2s; }
    .b { background: url(//cdn.example/x.png) no-repeat; margin: 3px; }`;
  assert.deepEqual(kinds(findLiterals('x.css', bad)), ['іменований колір', 'колір hex', 'колір функцією', 'розмір', 'розмір', 'розмір'].sort());
});

test('JS: ловить значення в рядках і inline-стилі; приватні поля й коментарі — ні', () => {
  const bad = `const ACCENT = '#7c3aed'; el.style.color = 'x'; h('p', { style: 'margin: 4px' }); const t = \`border: 1px solid red\`;`;
  assert.deepEqual(kinds(findLiterals('x.js', bad)), ['inline-стиль', 'inline-стиль', 'іменований колір', 'колір hex', 'розмір', 'розмір'].sort());
  const ok = `class A { #add = 1; #face() { return this.#add; } } // 12px, #fff
    /* white 4px */ const q = '[role=alert]'; const u = 'http://x//y'; // п'ять`;
  assert.deepEqual(findLiterals('x.js', ok), []);
});

test('дозволене не ловиться: var(), відсотки, fr, безрозмірні числа, list-style, селектори з :', () => {
  const ok = `/* 4px, #fff */ .a { padding: var(--space-2); flex: 999 1 0; min-inline-size: 60%; grid: 1fr / 1fr; line-height: 1.5; list-style: none; }
    .pill:hover:not(:disabled) { color: var(--color-text); }`;
  assert.deepEqual(findLiterals('x.css', ok), []);
});

test('HTML: атрибут style і літерали ловляться, коментарі — ні', () => {
  assert.deepEqual(kinds(findLiterals('x.html', '<!-- 4px --><p style="color: red">')), ['inline-стиль', 'іменований колір']);
});

test('tokens.css оголошує змінні на :root (успадковуються і в Shadow DOM)', () => {
  const css = readFileSync(TOKENS, 'utf8');
  assert.match(css, /:root\s*\{[^}]*--color-bg:/);
});
