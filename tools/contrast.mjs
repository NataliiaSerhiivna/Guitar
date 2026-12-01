// Друкує таблицю контрасту пар кольорів з src/ui/styles/tokens.css (WCAG AA). Запуск: `node tools/contrast.mjs`.
// Код виходу 1, якщо якась пара нижче порогу.
import { readFileSync } from 'node:fs';
import { checkPairs, parseColorTokens } from './lib/contrast.mjs';

const css = readFileSync(new URL('../src/ui/styles/tokens.css', import.meta.url), 'utf8');
const rows = checkPairs(parseColorTokens(css));

console.log('| Текст / елемент | Тло | Де | Контраст | Поріг | |');
console.log('|---|---|---|---|---|---|');
for (const r of rows) {
  const min = r.min ? `${r.min}:1` : '—';
  console.log(`| \`${r.fg}\` | \`${r.bg}\` | ${r.where} | ${r.ratio.toFixed(2)}:1 | ${min} | ${r.ok ? '✓' : '✗'} |`);
}
if (rows.some((r) => !r.ok)) process.exitCode = 1;
