// Спільне для тестів хуків: запуск справжнього скрипта зі зразковим JSON на stdin і тимчасові репозиторії.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const HOOKS = fileURLToPath(new URL('../../tools/hooks/', import.meta.url));

/**
 * @typedef {object} HookResult
 * @property {number | null} code
 * @property {any} json     розібраний stdout або undefined, якщо stdout порожній
 * @property {string} stderr
 */

/**
 * @param {string} hook файл у tools/hooks
 * @param {object | string} input JSON або сирий рядок
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {HookResult}
 */
export function runHook(hook, input, env = {}) {
  const base = { ...process.env };
  // Тести самі запускаються в сесії Claude Code — тека проєкту хука не має витікати з неї.
  delete base.CLAUDE_PROJECT_DIR;
  const result = spawnSync(process.execPath, [join(HOOKS, hook)], {
    input: typeof input === 'string' ? input : JSON.stringify(input),
    encoding: 'utf8',
    env: { ...base, ...env },
    windowsHide: true,
  });
  if (result.error) throw result.error;
  const out = result.stdout.trim();
  return { code: result.status, json: out === '' ? undefined : JSON.parse(out), stderr: result.stderr };
}

/** @param {HookResult} r */
export function denied(r) {
  return r.json?.hookSpecificOutput?.permissionDecision === 'deny' || r.code === 2;
}

/**
 * @param {string} tool
 * @param {string} command
 * @param {string} cwd
 */
export function toolInput(tool, command, cwd) {
  return { hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { command }, cwd };
}

/**
 * @param {string[]} args
 * @param {string} cwd
 */
export function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

/**
 * Тимчасовий git-репозиторій з одним комітом на гілці `branch`.
 * @param {string} branch
 * @param {Record<string, string>} [files]
 */
export function tempRepo(branch, files = { 'README.md': 'x\n' }) {
  const dir = mkdtempSync(join(tmpdir(), 'hook-test-'));
  git(['init', '-q', '-b', branch], dir);
  git(['config', 'user.email', 'test@example.com'], dir);
  git(['config', 'user.name', 'test'], dir);
  git(['config', 'core.autocrlf', 'false'], dir);
  // Глобальні налаштування розробника (підпис gpg, свої git-хуки) не мають вішати тести.
  git(['config', 'commit.gpgsign', 'false'], dir);
  git(['config', 'core.hooksPath', '.git/no-hooks'], dir);
  writeFiles(dir, files);
  git(['add', '-A'], dir);
  git(['commit', '-q', '-m', 'init'], dir);
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/**
 * @param {string} root
 * @param {Record<string, string>} files
 */
export function writeFiles(root, files) {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
}
