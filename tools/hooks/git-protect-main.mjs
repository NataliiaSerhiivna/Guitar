// PreToolUse (Bash, PowerShell): жодних `git commit` і `git push`, коли поточна гілка — main,
// і жодного push у main з іншої гілки (явний refspec, --all, --mirror).
// Гілку визначає `git symbolic-ref` у репозиторії, де виконається команда: cwd + `cd`/`pushd`/`popd`
// перед нею (з підоболонками Bash) + `git -C` + `--git-dir`/`--work-tree`/GIT_DIR. Аліаси й вкладені оболонки розкриваються.
import { existsSync } from 'node:fs';
import { runShellGuard } from './lib/hook-io.mjs';
import { gitCalls } from './lib/shell.mjs';
import { RESOLVE, currentBranch } from './lib/git-process.mjs';
import { protectedBranchProblem } from './lib/git-rules.mjs';

/** Підкоманди, які охороняє хук. */
const GUARDED = new Set(['commit', 'push']);

/**
 * @param {string} command
 * @param {string} cwd
 * @param {import('./lib/shell.mjs').Dialect} dialect
 * @returns {string | undefined}
 */
function decide(command, cwd, dialect) {
  for (const { call, dir } of gitCalls(command, { ...RESOLVE, cwd, dialect })) {
    if (!GUARDED.has(call.subcommand)) continue;
    // Теки ще немає (`git clone x && cd x && git commit`) — гілку не визначити заздалегідь.
    const branch = dir === undefined || !existsSync(dir) ? undefined : currentBranch(dir, call);
    if (branch === null) continue;
    const problem = protectedBranchProblem(/** @type {'commit' | 'push'} */ (call.subcommand), call.args, branch);
    if (problem) return problem;
  }
  return undefined;
}

await runShellGuard('git-protect-main.mjs', decide, /git[\s\S]*(commit|push)/);
