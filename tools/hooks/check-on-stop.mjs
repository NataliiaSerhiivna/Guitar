// Stop: якщо в src/ або test/ є незакомічені зміни — ESLint і dependency-cruiser (те саме, що `npm run check`)
// перед завершенням відповіді. Помилки повертаються агентові (`decision: block`), і він мусить їх виправити.
//
// Інструменти запускаються напряму через node, а не `npm run`: у PowerShell з кириличним шляхом
// `npm run` іноді мовчки нічого не робить. Швидкість (Stop спрацьовує після кожної відповіді):
//   - ESLint з --cache у node_modules/.cache;
//   - відбиток незакомічених змін: якщо після зеленої перевірки нічого не змінилося, перевірка не повторюється;
//   - обидва інструменти паралельно.
// Якщо сам хук не може перевірити (немає node_modules, помилка хука) — не блокує, а попереджає (fail-open):
// остаточну перевірку роблять `npm run check` і CI.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readStdin } from './lib/hook-io.mjs';

/** Теки, зміни в яких запускають перевірку. */
const WATCHED = ['src', 'test'];
const CACHE_DIR = 'node_modules/.cache/claude-hooks';
const STATE_FILE = `${CACHE_DIR}/check-on-stop.json`;
/** Скільки символів виводу інструмента повертати агентові. */
const MAX_OUTPUT = 6000;

/**
 * Перевірки — ті самі, що в `npm run check` (package.json).
 * @type {{ name: string, bin: string, args: string[] }[]}
 */
const CHECKS = [
  { name: 'ESLint', bin: 'node_modules/eslint/bin/eslint.js', args: ['--cache', '--cache-location', `${CACHE_DIR}/eslint`, '.'] },
  { name: 'dependency-cruiser', bin: 'node_modules/dependency-cruiser/bin/dependency-cruiser.mjs', args: ['src', '--config', '.dependency-cruiser.cjs'] },
];

/**
 * @param {string[]} args
 * @param {string} cwd
 */
function git(args, cwd) {
  const result = spawnSync('git', args, { cwd, encoding: 'buffer', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr.toString('utf8')}`);
  return result.stdout;
}

/**
 * Відбиток незакомічених змін у WATCHED: список змінених шляхів і їхній поточний вміст.
 * Порожній рядок — змін немає.
 * @param {string} root
 */
function fingerprint(root) {
  const status = git(['-c', 'core.quotePath=false', 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--', ...WATCHED], root).toString('utf8');
  if (status === '') return '';
  const hash = createHash('sha256').update(status);
  for (const entry of status.split('\0')) {
    const path = entry.slice(3);
    // Видалені файли, а також теки (підмодулі) — лише в списку статусу, вмісту немає.
    if (path === '' || !existsSync(join(root, path)) || !statSync(join(root, path)).isFile()) continue;
    hash.update('\0').update(path).update('\0').update(readFileSync(join(root, path)));
  }
  return hash.digest('hex');
}

/**
 * @param {string} root
 * @param {{ name: string, bin: string, args: string[] }} check
 * @returns {Promise<{ name: string, status: 'ok' | 'failed' | 'skipped', output: string }>}
 */
function run(root, check) {
  if (!existsSync(join(root, check.bin))) return Promise.resolve({ name: check.name, status: 'skipped', output: `немає ${check.bin}` });
  return new Promise((done) => {
    const child = spawn(process.execPath, [check.bin, ...check.args], { cwd: root, windowsHide: true });
    let output = '';
    child.stdout.on('data', (d) => (output += d));
    child.stderr.on('data', (d) => (output += d));
    child.on('error', (error) => done({ name: check.name, status: 'skipped', output: error.message }));
    child.on('close', (code) => done({ name: check.name, status: code === 0 ? 'ok' : 'failed', output: output.trim() }));
  });
}

/** @param {string} root */
function readState(root) {
  try {
    return JSON.parse(readFileSync(join(root, STATE_FILE), 'utf8'));
  } catch {
    return {};
  }
}

/** @param {string} root @param {object} state */
function writeState(root, state) {
  mkdirSync(join(root, CACHE_DIR), { recursive: true });
  writeFileSync(join(root, STATE_FILE), JSON.stringify(state));
}

/** @param {object} value */
function reply(value) {
  process.stdout.write(JSON.stringify(value));
}

/** @param {string} text */
function clip(text) {
  return text.length > MAX_OUTPUT ? `${text.slice(0, MAX_OUTPUT)}\n… (обрізано, повністю — npm run check)` : text;
}

async function main() {
  const input = JSON.parse((await readStdin()) || '{}');
  const start = String(process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd());
  const root = git(['rev-parse', '--show-toplevel'], start).toString('utf8').trim();

  const print = fingerprint(root);
  if (print === '') return;
  const state = readState(root);
  if (state.green === print) return;

  // Агент уже раз отримав ці помилки і нічого не змінив — вдруге не блокуємо, щоб не зациклитись.
  if (input.stop_hook_active && state.failed === print) {
    reply({ systemMessage: 'check-on-stop: lint / dependency-cruiser досі з помилками після повторної спроби; перевірте `npm run check`.' });
    return;
  }

  const began = Date.now();
  const results = await Promise.all(CHECKS.map((check) => run(root, check)));
  const seconds = ((Date.now() - began) / 1000).toFixed(1);
  const failed = results.filter((r) => r.status === 'failed');
  const skipped = results.filter((r) => r.status === 'skipped');

  if (failed.length > 0) {
    writeState(root, { failed: print });
    const details = failed.map((r) => `### ${r.name}\n${clip(r.output)}`).join('\n\n');
    reply({
      decision: 'block',
      reason: `Хук check-on-stop: у src/ або test/ є незакомічені зміни, і перевірка (як \`npm run check\`, ${seconds} с) не проходить. Виправ і заверши відповідь знову.\n\n${details}`,
    });
    return;
  }
  if (skipped.length > 0) {
    reply({ systemMessage: `check-on-stop: перевірку не виконано (${skipped.map((r) => `${r.name}: ${r.output}`).join('; ')}). Запустіть \`npm run check\`.` });
    return;
  }
  writeState(root, { green: print });
}

try {
  await main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  reply({ systemMessage: `check-on-stop: хук зламався, перевірку не виконано (${message}). Запустіть \`npm run check\` і виправте tools/hooks/check-on-stop.mjs.` });
}
