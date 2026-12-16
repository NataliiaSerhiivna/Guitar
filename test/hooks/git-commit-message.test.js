// Хук git-commit-message.mjs: `git commit` лише з `-F <файл>` (CLAUDE.md, розділ «Команди»).
// Кожен випадок запускає справжній скрипт зі зразковим JSON на stdin, як це робить Claude Code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { denied, git, runHook, tempRepo, toolInput } from './helpers.js';

const HOOK = 'git-commit-message.mjs';
const CWD = process.cwd();

/** Команди, які мають бути заблоковані, і фрагмент причини. */
const BLOCKED = [
  ['Bash', 'git commit -m "M14: текст"', '-m'],
  ['Bash', 'git commit -am fix', '-m'],
  ['Bash', 'git commit -m"злите"', '-m'],
  ['Bash', 'git commit --message=x', '-m'],
  ['Bash', 'git commit --message x', '-m'],
  ['Bash', 'git add -A && git commit -m "a; b && c"', '-m'],
  ['Bash', 'cd /c/x && git -C repo commit -F msg.txt -m extra', '-m'],
  ['Bash', 'git commit -F - <<\'EOF\'\nтекст\nEOF', '-F -'],
  ['Bash', 'git commit --file=- < msg.txt', '-F -'],
  ['Bash', 'git commit --file - < msg.txt', '-F -'],
  ['Bash', 'git commit -F-', '-F -'],
  ['Bash', 'git commit', 'без -F'],
  ['Bash', 'git commit --amend', 'без -F'],
  ['Bash', 'git -c core.editor=vim commit', 'без -F'],
  ['Bash', '/usr/bin/git commit -m x', '-m'],
  ['Bash', 'GIT_AUTHOR_NAME=x git commit -m y', '-m'],
  ['PowerShell', "git commit -m 'M14: текст'", '-m'],
  ['PowerShell', "git add .; git commit -m 'a'", '-m'],
  ['PowerShell', "git commit -F - @'\nперший рядок\nдругий\n'@", '-F -'],
  ['PowerShell', "@'\nтекст\n'@ | git commit -F -", '-F -'],
  ['PowerShell', '& git.exe commit -m x', '-m'],
  ['PowerShell', 'git add -A; if ($?) { git commit -m "x" }', '-m'],
  // Після рев'ю: у PowerShell `\` — звичайний символ, і `"…\"` закриває рядок.
  ['PowerShell', 'Set-Location "C:\\Users\\User\\"; git commit -m x', '-m'],
  ['Bash', 'git commit -c HEAD', 'редактор'],
  ['Bash', 'git commit -F msg.txt -e', 'редактор'],
  ['Bash', 'git commit -F msg.txt --edit', 'редактор'],
  ['Bash', 'bash -c "git commit -m x"', '-m'],
  ['Bash', "sh -c 'cd x && git commit -m \"a b\"'", '-m'],
  ['PowerShell', 'cmd /c "git commit -m x"', '-m'],
  ['PowerShell', 'powershell -NoProfile -Command "git commit -m x"', '-m'],
  ['PowerShell', "Invoke-Expression 'git commit -m x'", '-m'],
];

/** Команди, які хук пропускає. */
const ALLOWED = [
  ['Bash', 'git commit -F /tmp/msg.txt'],
  ['Bash', 'git commit -F "C:/Users/User/AppData/Local/Temp/claude/msg.txt"'],
  ['Bash', 'git commit --file=msg.txt'],
  ['Bash', 'git commit -qF msg.txt'],
  ['Bash', 'git commit --amend --no-edit'],
  ['Bash', 'git commit -C HEAD'],
  ['Bash', 'git commit --fixup abc123'],
  ['Bash', 'git log -m --oneline'],
  ['Bash', 'git status && git diff'],
  ['Bash', 'echo "git commit -m x"'],
  ['Bash', 'grep -rn "commit -m" docs/'],
  ['Bash', 'git commit -F msg.txt -- "файл -m.txt"'],
  ['Bash', 'cat <<EOF > msg.txt\ngit commit -m в тексті\nEOF\ngit commit -F msg.txt'],
  ['PowerShell', 'git commit -F C:\\Users\\User\\msg.txt'],
  ['PowerShell', "Set-Content msg.txt 'git commit -m x'; git commit -F msg.txt"],
  ['PowerShell', 'npm test'],
  // Після рев'ю: коментар — не аргументи; --no-edit після -e скасовує редактор.
  ['Bash', 'git commit -F msg.txt  # не -m'],
  ['PowerShell', 'git commit -F msg.txt  # не -m'],
  ['Bash', 'git commit --amend -e --no-edit'],
  ['Bash', 'bash -c "git status"'],
];

for (const [tool, command, fragment] of BLOCKED) {
  test(`блокує (${tool}): ${command.replace(/\n/g, '⏎')}`, () => {
    const r = runHook(HOOK, toolInput(tool, command, CWD));
    assert.equal(r.code, 0, r.stderr);
    assert.ok(denied(r), 'команду не заблоковано');
    assert.match(r.json.hookSpecificOutput.permissionDecisionReason, new RegExp(fragment.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')));
    assert.match(r.json.hookSpecificOutput.permissionDecisionReason, /git commit -F <шлях до файлу>/, 'немає підказки, як правильно');
  });
}

for (const [tool, command] of ALLOWED) {
  test(`пропускає (${tool}): ${command.replace(/\n/g, '⏎')}`, () => {
    const r = runHook(HOOK, toolInput(tool, command, CWD));
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.json, undefined);
  });
}

test('аліас git розкривається: `git ci -m` при alias.ci=commit — блокує', () => {
  const repo = tempRepo('p6');
  try {
    git(['config', 'alias.ci', 'commit -v'], repo.dir);
    git(['config', 'alias.shci', '!git commit -m'], repo.dir);
    assert.ok(denied(runHook(HOOK, toolInput('Bash', 'git ci -m x', repo.dir))), 'аліас не розкрито');
    assert.ok(denied(runHook(HOOK, toolInput('Bash', 'git shci x', repo.dir))), 'аліас-оболонку не розкрито');
    assert.equal(runHook(HOOK, toolInput('Bash', 'git ci -F msg.txt', repo.dir)).json, undefined);
  } finally {
    repo.cleanup();
  }
});

test('інші інструменти не перевіряє', () => {
  const r = runHook(HOOK, { tool_name: 'Write', tool_input: { file_path: 'x', content: 'git commit -m x' }, cwd: CWD });
  assert.equal(r.code, 0);
  assert.equal(r.json, undefined);
});

test('зламаний ввід зі згадкою git commit — блокує (fail-closed)', () => {
  const r = runHook(HOOK, '{"tool_name":"Bash","tool_input":{"command":"git commit -m x"');
  assert.equal(r.code, 2);
  assert.match(r.stderr, /зламався/);
});

test('JSON з BOM (pipe у PowerShell 5.1) розбирається, а не вважається зламаним', () => {
  const r = runHook(HOOK, `\uFEFF${JSON.stringify(toolInput('PowerShell', 'git commit -F msg.txt', CWD))}`);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json, undefined);
});

test('зламаний ввід без git — пропускає', () => {
  const r = runHook(HOOK, '{"tool_name":"Bash","tool_input":{"command":"ls"');
  assert.equal(r.code, 0);
});
