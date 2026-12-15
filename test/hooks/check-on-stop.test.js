// Хук check-on-stop.mjs: незакомічені зміни в src/ або test/ → lint + dependency-cruiser перед завершенням відповіді.
// Справжні ESLint і dependency-cruiser тут підмінено скриптами в node_modules тимчасового репозиторію:
// вони рахують запуски і падають, якщо поруч лежить файл `<назва>.fail` (його текст — «помилки»).
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runHook, tempRepo, writeFiles } from './helpers.js';

const HOOK = 'check-on-stop.mjs';

const FAKE_TOOL = `
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const name = basename(dirname(dirname(fileURLToPath(import.meta.url))));
appendFileSync(join(process.cwd(), name + '.runs'), 'x');
const fail = join(process.cwd(), name + '.fail');
if (existsSync(fail)) { console.log(readFileSync(fail, 'utf8')); process.exit(1); }
`;

/** @type {{ dir: string, cleanup: () => void }} */
let repo;
beforeEach(() => {
  repo = tempRepo('p6', {
    'src/a.js': 'export const a = 1;\n',
    'test/a.test.js': '// тест\n',
    'docs/x.md': 'x\n',
    '.gitignore': 'node_modules/\n*.runs\n*.fail\n',
  });
  writeFiles(repo.dir, {
    'node_modules/eslint/bin/eslint.js': FAKE_TOOL,
    'node_modules/dependency-cruiser/bin/dependency-cruiser.mjs': FAKE_TOOL,
    'node_modules/eslint/package.json': '{"type":"module"}',
  });
});
afterEach(() => repo.cleanup());

/** @param {string} tool @returns {number} */
const runs = (tool) => (existsSync(join(repo.dir, `${tool}.runs`)) ? readFileSync(join(repo.dir, `${tool}.runs`), 'utf8').length : 0);
/** @param {object} [extra] */
const stop = (extra = {}) => runHook(HOOK, { hook_event_name: 'Stop', stop_hook_active: false, cwd: repo.dir, ...extra });
/** @param {string} tool @param {string} text */
const failWith = (tool, text) => writeFileSync(join(repo.dir, `${tool}.fail`), text);

test('без змін у src/ і test/ нічого не запускає', () => {
  writeFiles(repo.dir, { 'docs/x.md': 'змінено\n' });
  const r = stop();
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json, undefined);
  assert.equal(runs('eslint'), 0);
  assert.equal(runs('dependency-cruiser'), 0);
});

test('зміни в src/ і перевірка зелена — пропускає', () => {
  writeFiles(repo.dir, { 'src/a.js': 'export const a = 2;\n' });
  const r = stop();
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json, undefined);
  assert.equal(runs('eslint'), 1);
  assert.equal(runs('dependency-cruiser'), 1);
});

test('помилка ESLint у зміненому src/ — блокує й повертає вивід агентові', () => {
  writeFiles(repo.dir, { 'src/a.js': 'export const a = b;\n' });
  failWith('eslint', "src/a.js 1:18 error 'b' is not defined no-undef");
  const r = stop();
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json?.decision, 'block');
  assert.match(r.json.reason, /'b' is not defined/);
  assert.match(r.json.reason, /### ESLint/);
});

test('порушення dependency-cruiser у новому файлі в новій теці — блокує', () => {
  // Без --untracked-files=all git показав би лише `test/new/` — теку, а не файл.
  writeFiles(repo.dir, { 'test/new/x.test.js': '// новий\n' });
  failWith('dependency-cruiser', 'error domain-is-pure: src/domain/x.js → src/ui/y.js');
  const r = stop();
  assert.equal(r.json?.decision, 'block');
  assert.match(r.json.reason, /domain-is-pure/);
});

test('після зеленої перевірки без нових змін — не перевіряє вдруге (відбиток)', () => {
  writeFiles(repo.dir, { 'src/a.js': 'export const a = 3;\n' });
  stop();
  stop();
  assert.equal(runs('eslint'), 1);
  writeFiles(repo.dir, { 'src/a.js': 'export const a = 4;\n' });
  stop();
  assert.equal(runs('eslint'), 2);
});

test('зміна вмісту нового файлу в новій теці після зеленої перевірки — перевіряє знову', () => {
  writeFiles(repo.dir, { 'src/feature/x.js': 'export const x = 1;\n' });
  assert.equal(stop().json, undefined);
  writeFiles(repo.dir, { 'src/feature/x.js': 'export const x = y;\n' });
  failWith('eslint', "src/feature/x.js 'y' is not defined");
  assert.equal(stop().json?.decision, 'block');
});

test('після блоку агент нічого не змінив — вдруге не блокує, лише попереджає (без циклу)', () => {
  writeFiles(repo.dir, { 'src/a.js': 'export const a = b;\n' });
  failWith('eslint', 'помилка');
  assert.equal(stop().json?.decision, 'block');
  const again = stop({ stop_hook_active: true });
  assert.equal(again.json?.decision, undefined);
  assert.match(again.json?.systemMessage ?? '', /досі з помилками/);
});

test('після блоку агент змінив код, а помилки лишились — блокує знову', () => {
  writeFiles(repo.dir, { 'src/a.js': 'export const a = b;\n' });
  failWith('eslint', 'помилка');
  stop();
  writeFiles(repo.dir, { 'src/a.js': 'export const a = c;\n' });
  assert.equal(stop({ stop_hook_active: true }).json?.decision, 'block');
});

test('немає інструментів у node_modules — не блокує, але попереджає (fail-open)', () => {
  rmSync(join(repo.dir, 'node_modules'), { recursive: true, force: true });
  writeFiles(repo.dir, { 'src/a.js': 'export const a = 5;\n' });
  const r = stop();
  assert.equal(r.json?.decision, undefined);
  assert.match(r.json?.systemMessage ?? '', /не виконано/);
});

test('зламаний ввід — не блокує, але попереджає (fail-open)', () => {
  const r = runHook(HOOK, '{"hook_event_name":"Stop"');
  assert.equal(r.code, 0);
  assert.equal(r.json?.decision, undefined);
  assert.match(r.json?.systemMessage ?? '', /зламався/);
});

test('видалений файл у src/ — теж зміна, перевірка запускається', () => {
  unlinkSync(join(repo.dir, 'src/a.js'));
  stop();
  assert.equal(runs('eslint'), 1);
});
