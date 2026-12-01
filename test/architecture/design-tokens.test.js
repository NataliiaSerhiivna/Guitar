// П2 (ADR-0020): кольори й розміри в src/ui є лише в src/ui/styles/tokens.css.
// Будь-який інший файл UI (CSS, JS компонентів, index.html) бере їх через var(--…).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const UI = join(ROOT, 'src', 'ui');
const TOKENS = join(UI, 'styles', 'tokens.css');

/** Що вважаємо «зашитим» значенням. Відсотки, fr, 0 і безрозмірні числа (flex, line-height) дозволені. */
const LITERALS = {
  'колір hex': /#[0-9a-f]{3,8}\b(?![-\w])/gi,
  'колір функцією': /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-mix)\(/gi,
  'іменований колір': /:\s*(?:white|black|red|green|blue|gray|grey|purple|violet|orange|yellow)\b/gi,
  розмір: /(?<![\w-])\d*\.?\d+(?:px|rem|em|vh|vw|dvh|svh|lvh|vmin|vmax|pt|ch|ex|ms|s)\b/gi,
  // el.style…, атрибут style="…", властивість { style: … } у h(); `list-style:` у CSS — не воно.
  'inline-стиль': /\.style\b|(?<![\w-])style\s*=|[{,]\s*style\s*:/g,
};

/** @param {string} dir @returns {string[]} */
const files = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : /\.(css|js)$/.test(e.name) ? [join(dir, e.name)] : [],
  );

/** Коментарі не перевіряємо: у них законно згадуються «4px», «#rgb» тощо. */
const stripComments = (/** @type {string} */ text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1').replace(/<!--[\s\S]*?-->/g, '');

/** @param {string} text */
function findLiterals(text) {
  const code = stripComments(text);
  return Object.entries(LITERALS).flatMap(([kind, re]) => [...code.matchAll(re)].map((m) => `${kind}: ${m[0].trim()}`));
}

test('файли UI поза tokens.css не містять кольорів і розмірів', () => {
  const targets = [...files(UI).filter((f) => f !== TOKENS), join(ROOT, 'index.html')];
  assert.ok(targets.some((f) => f.endsWith('app.css')), 'app.css має бути серед перевірених файлів');
  const found = targets.flatMap((f) => findLiterals(readFileSync(f, 'utf8')).map((hit) => `${relative(ROOT, f)} — ${hit}`));
  assert.deepEqual(found, []);
});

test('перевірка ловить зашиті значення (не завжди зелена)', () => {
  const bad = `.a { color: #7c3aed; padding: 12px; background: rgb(0 0 0); border-color: white; transition: all 0.2s; }
    el.style.color = 'x';`;
  assert.deepEqual(
    findLiterals(bad).map((s) => s.split(':')[0]).sort(),
    ['inline-стиль', 'іменований колір', 'колір hex', 'колір функцією', 'розмір', 'розмір'].sort(),
  );
});

test('дозволене не ловиться: var(), відсотки, fr, безрозмірні числа, коментарі', () => {
  const ok = `/* 4px, #fff */ .a { padding: var(--space-2); flex: 999 1 0; min-inline-size: 60%; grid: 1fr / 1fr; line-height: 1.5; }
    const q = '[role=alert]'; // 12px`;
  assert.deepEqual(findLiterals(ok), []);
});

test('tokens.css оголошує змінні на :root (успадковуються і в Shadow DOM)', () => {
  const css = readFileSync(TOKENS, 'utf8');
  assert.match(css, /:root\s*\{[^}]*--color-bg:/);
});
