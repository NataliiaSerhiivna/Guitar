// П2: контраст тексту й елементів на темному тлі (WCAG AA) рахується зі справжніх змінних tokens.css.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkPairs, contrastRatio, parseColorTokens, PAIRS } from '../../tools/lib/contrast.mjs';

const css = readFileSync(new URL('../../src/ui/styles/tokens.css', import.meta.url), 'utf8');

test('формула WCAG: чорне на білому 21:1, однакові кольори 1:1, #rgb = #rrggbb', () => {
  assert.equal(contrastRatio('#000000', '#ffffff'), 21);
  assert.equal(contrastRatio('#7c3aed', '#7c3aed'), 1);
  assert.equal(contrastRatio('#fff', '#767676').toFixed(2), '4.54'); // відома межа AA для сірого
});

test('усі пари «текст/тло» і межі елементів з tokens.css проходять поріг AA', () => {
  const failed = checkPairs(parseColorTokens(css)).filter((r) => !r.ok);
  assert.deepEqual(
    failed.map((r) => `${r.fg} / ${r.bg}: ${r.ratio.toFixed(2)} < ${r.min}`),
    [],
  );
});

test('пара з невідомою змінною — помилка, а не тихий пропуск', () => {
  assert.throws(() => checkPairs(parseColorTokens(css), [{ fg: '--color-gone', bg: '--color-bg', kind: 'text', where: '' }]), /--color-gone/);
});

test('погана пара ловиться (перевірка не завжди зелена)', () => {
  const tokens = new Map([['--a', '#777777'], ['--b', '#888888']]);
  const [row] = checkPairs(tokens, [{ fg: '--a', bg: '--b', kind: 'text', where: '' }]);
  assert.equal(row.ok, false);
});

test('пари не повторюються: одна пара — один рядок, де вживається — у `where`', () => {
  const keys = PAIRS.map((p) => `${p.fg} / ${p.bg}`);
  assert.deepEqual(keys.filter((k, i) => keys.indexOf(k) !== i), []);
});
