// Перевіряє, що правила шарів справді ловлять порушення (критерій готовності M0).
// Без цього тесту зелений `npm run check` міг би означати лише, що правила нічого не перевіряють.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { cruise } from 'dependency-cruiser';
import { ESLint } from 'eslint';

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const config = require('../../.dependency-cruiser.cjs');

/**
 * Проганяє dependency-cruiser по `src` фікстури і повертає порушення у вигляді рядків «правило: файл».
 * @param {string} fixture тека в test/fixtures
 * @returns {Promise<string[]>}
 */
async function violations(fixture) {
  const baseDir = fileURLToPath(new URL(`../fixtures/${fixture}/`, import.meta.url));
  const result = await cruise(['src'], {
    baseDir,
    validate: true,
    ruleSet: { forbidden: config.forbidden },
    ...config.options,
  });
  if (typeof result.output === 'string') throw new Error('очікувався об’єкт результату');
  return result.output.summary.violations.map((v) => `${v.rule.name}: ${v.from}`).sort();
}

test('dependency-cruiser ловить кожне навмисне порушення шарів', async () => {
  const expected = [
    'adapters-not-to-app-or-ui: src/adapters/db.js',
    'app-only-domain-and-ports: src/app/service.js',
    'domain-imports-nothing: src/domain/uses-app.js',
    'domain-imports-nothing: src/domain/uses-node.js',
    'domain-imports-nothing: src/domain/uses-npm.js',
    'no-circular: src/domain/cycle-a.js', // цикл a↔b звітується один раз
    'nobody-imports-main: src/ui/imports-main.js',
    'not-to-unresolvable: src/ui/unresolvable.js',
    'ports-only-domain: src/ports/repo.js',
    'ui-only-app: src/ui/screen.js',
    'ui-only-app: src/ui/imports-main.js',
    'ui-only-app: src/ui/unresolvable.js',
  ].sort();
  assert.deepEqual(await violations('layers-bad'), expected);
});

test('дозволені за architecture.md імпорти не дають порушень', async () => {
  assert.deepEqual(await violations('layers-ok'), []);
});

/**
 * Лінтить фрагмент коду так, ніби він лежить за шляхом filePath.
 * @param {string} filePath
 * @param {string} code
 * @returns {Promise<string[]>} ідентифікатори правил, що спрацювали
 */
async function lint(filePath, code) {
  const eslint = new ESLint({ cwd: ROOT });
  const [result] = await eslint.lintText(code, { filePath });
  return result.messages.map((m) => m.ruleId ?? m.message);
}

for (const layer of ['domain', 'ports', 'app']) {
  test(`ESLint забороняє браузерні та Node API у src/${layer}`, async () => {
    for (const api of ['window.innerWidth', 'document.title', 'navigator.mediaDevices', 'process.env']) {
      const rules = await lint(`src/${layer}/probe.js`, `export const x = () => ${api};\n`);
      assert.deepEqual(rules, ['no-undef'], `${api} у src/${layer}`);
    }
  });
}

test('ESLint дозволяє браузерні API в адаптерах і UI та вбудовані об’єкти мови в домені', async () => {
  assert.deepEqual(await lint('src/adapters/probe.js', 'export const x = () => navigator.mediaDevices;\n'), []);
  assert.deepEqual(await lint('src/ui/probe.js', 'export const x = () => document.title;\n'), []);
  assert.deepEqual(await lint('src/domain/probe.js', 'export const x = () => Math.max(...new Set([1]));\n'), []);
});
