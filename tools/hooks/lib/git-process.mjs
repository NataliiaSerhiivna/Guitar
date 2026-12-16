// Запити до справжнього git для хуків: аліаси й поточна гілка.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';

/**
 * @param {string[]} args
 * @param {string} cwd
 * @param {Record<string, string>} [env]
 */
function git(args, cwd, env = {}) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, env: { ...process.env, ...env } });
  if (result.error) throw result.error;
  return result;
}

/**
 * Значення `alias.<name>` у репозиторії теки, або undefined.
 * @param {string} dir
 * @param {string} name
 */
export function aliasOf(dir, name) {
  if (!existsSync(dir)) return undefined;
  const result = git(['config', '--get', `alias.${name}`], dir);
  return result.status === 0 ? result.stdout.trim() : undefined;
}

/**
 * Поточна гілка в репозиторії виклику (тека + `--git-dir`/`--work-tree` + GIT_DIR).
 * null — не репозиторій або detached HEAD: тоді й коміт у main неможливий.
 * @param {string} dir
 * @param {import('./shell.mjs').GitCall} call
 * @returns {string | null}
 */
export function currentBranch(dir, call) {
  const result = git([...call.repoArgs, 'symbolic-ref', '--quiet', '--short', 'HEAD'], dir, call.repoEnv);
  return result.status === 0 ? result.stdout.trim() : null;
}

/** Спільні параметри розбору для хуків. */
export const RESOLVE = { resolve, home: homedir(), aliasOf };
