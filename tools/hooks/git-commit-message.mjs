// PreToolUse (Bash, PowerShell): `git commit` лише з `-F <файл>` (CLAUDE.md, розділ «Команди»).
// Блокує -m / --message, -F - / --file=- і коміт, що відкрив би редактор (без -F, -c, -e).
// Бачить і git усередині `bash -c`, `powershell -Command`, `cmd /c`, `Invoke-Expression`, і аліаси git.
import { runShellGuard } from './lib/hook-io.mjs';
import { gitCalls } from './lib/shell.mjs';
import { RESOLVE } from './lib/git-process.mjs';
import { commitMessageProblem } from './lib/git-rules.mjs';

/**
 * @param {string} command
 * @param {string} cwd
 * @param {import('./lib/shell.mjs').Dialect} dialect
 * @returns {string | undefined}
 */
function decide(command, cwd, dialect) {
  for (const { call } of gitCalls(command, { ...RESOLVE, cwd, dialect })) {
    if (call.subcommand !== 'commit') continue;
    const problem = commitMessageProblem(call.args);
    if (problem) return problem;
  }
  return undefined;
}

await runShellGuard('git-commit-message.mjs', decide, /git[\s\S]*commit/);
