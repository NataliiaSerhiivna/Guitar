// Спільне для хуків Claude Code: читання JSON зі stdin, відповіді PreToolUse і поведінка при власній помилці.
// Протокол: https://docs.claude.com/en/docs/claude-code/hooks — JSON на stdout з кодом 0 або код 2 зі stderr.

/**
 * Інструменти, у яких агент виконує команди оболонки, і діалект їхніх команд.
 * @type {Record<string, import('./shell.mjs').Dialect>}
 */
export const SHELL_TOOLS = { Bash: 'bash', PowerShell: 'powershell' };

/**
 * Увесь stdin як текст. BOM на початку відкидається: PowerShell 5.1 додає його, коли передає рядок у pipe.
 * @returns {Promise<string>}
 */
export async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, '');
}

/**
 * Заборона виклику інструмента: агент отримує причину і не виконує команду.
 * @param {string} reason
 */
export function denyToolUse(reason) {
  process.stdout.write(
    JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }),
  );
}

/**
 * Запускає гардовий хук PreToolUse для команд оболонки. Якщо сам хук упав, а команда схожа на ту,
 * яку він охороняє (`looksGuarded` на сирому вводі), — блокує з кодом 2 (fail-closed): зламаний захист
 * не має мовчки пропускати заборонену дію. Інші команди при падінні пропускаються, щоб зламаний хук
 * не зупинив усю роботу.
 * @param {string} name назва файлу хука для повідомлення
 * @param {(command: string, cwd: string, dialect: import('./shell.mjs').Dialect) => string | undefined} decide причина заборони або undefined
 * @param {RegExp} looksGuarded
 */
export async function runShellGuard(name, decide, looksGuarded) {
  let raw = '';
  try {
    raw = await readStdin();
    const input = JSON.parse(raw);
    const dialect = Object.hasOwn(SHELL_TOOLS, input.tool_name) ? SHELL_TOOLS[input.tool_name] : undefined;
    if (!dialect) return;
    const command = String(input.tool_input?.command ?? '');
    const reason = decide(command, String(input.cwd ?? process.cwd()), dialect);
    if (reason) denyToolUse(reason);
  } catch (error) {
    if (!looksGuarded.test(raw)) return;
    const message = error instanceof Error ? error.stack ?? error.message : String(error);
    process.stderr.write(`Хук tools/hooks/${name} зламався, тому команду заблоковано (fail-closed). Виправ хук.\n${message}\n`);
    process.exitCode = 2;
  }
}
