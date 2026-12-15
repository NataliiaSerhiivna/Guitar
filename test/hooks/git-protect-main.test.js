// Хук git-protect-main.mjs: жодних commit / push на main і жодного push у main з іншої гілки.
// Гілку хук бере зі справжнього git, тож тести працюють на тимчасових репозиторіях.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { denied, git, runHook, tempRepo, toolInput } from './helpers.js';

const HOOK = 'git-protect-main.mjs';
const onMain = tempRepo('main');
const onFeature = tempRepo('p6-agent-hooks');
const notRepo = mkdtempSync(join(tmpdir(), 'hook-norepo-'));
after(() => {
  onMain.cleanup();
  onFeature.cleanup();
  rmSync(notRepo, { recursive: true, force: true });
});

/** [інструмент, команда, тека запуску, чи блокує] */
const CASES = [
  ['Bash', 'git commit -F msg.txt', onMain.dir, true],
  ['Bash', 'git push', onMain.dir, true],
  ['Bash', 'git push -u origin main', onMain.dir, true],
  ['PowerShell', 'git add -A; git commit -F msg.txt', onMain.dir, true],
  ['Bash', `git -C "${onMain.dir}" commit -F msg.txt`, onFeature.dir, true],
  ['PowerShell', `Set-Location "${onMain.dir}"; git commit -F msg.txt`, onFeature.dir, true],
  ['Bash', `cd "${onMain.dir}" && git push`, onFeature.dir, true],
  ['Bash', 'git push origin main', onFeature.dir, true],
  ['Bash', 'git push origin HEAD:main', onFeature.dir, true],
  ['Bash', 'git push origin +p6-agent-hooks:refs/heads/main', onFeature.dir, true],
  ['Bash', 'git push --all origin', onFeature.dir, true],
  ['Bash', 'git push --mirror', onFeature.dir, true],
  ['Bash', 'cd "$REPO" && git commit -F msg.txt', onFeature.dir, true],
  ['Bash', 'git commit -F msg.txt', onFeature.dir, false],
  ['Bash', 'git push -u origin p6-agent-hooks', onFeature.dir, false],
  ['Bash', 'git push', onFeature.dir, false],
  ['PowerShell', `git -C "${onFeature.dir}" commit -F msg.txt`, onMain.dir, false],
  ['Bash', 'git status && git log --oneline main', onMain.dir, false],
  ['Bash', 'git switch -c p7', onMain.dir, false],
  ['Bash', 'git commit -F msg.txt', notRepo, false],
  // Після рев'ю: підоболонка, popd, --git-dir / GIT_DIR, вкладені оболонки.
  ['Bash', `(cd "${onFeature.dir}"); git commit -F msg.txt`, onMain.dir, true],
  ['Bash', `(cd "${onMain.dir}" && git commit -F msg.txt)`, onFeature.dir, true],
  ['Bash', `pushd "${onFeature.dir}"; popd; git commit -F msg.txt`, onMain.dir, true],
  ['PowerShell', `Push-Location "${onFeature.dir}"; Pop-Location; git commit -F msg.txt`, onMain.dir, true],
  ['PowerShell', `(Set-Location "${onFeature.dir}"); git commit -F msg.txt`, onMain.dir, false],
  ['Bash', 'popd; git commit -F msg.txt', onFeature.dir, true],
  ['Bash', `git --git-dir="${onMain.dir}/.git" --work-tree="${onMain.dir}" commit -F msg.txt`, onFeature.dir, true],
  ['Bash', `GIT_DIR="${onMain.dir}/.git" git commit -F msg.txt`, onFeature.dir, true],
  ['Bash', `bash -c "cd '${onMain.dir}' && git push"`, onFeature.dir, true],
  ['PowerShell', `cmd /c "git -C ${onMain.dir} commit -F msg.txt"`, onFeature.dir, true],
];

for (const [tool, command, cwd, blocked] of CASES) {
  const where = cwd === onMain.dir ? 'main' : cwd === onFeature.dir ? 'гілка' : 'не репозиторій';
  test(`${blocked ? 'блокує' : 'пропускає'} (${tool}, ${where}): ${command.replaceAll(onMain.dir, '<main>').replaceAll(onFeature.dir, '<гілка>')}`, () => {
    const r = runHook(HOOK, toolInput(tool, command, cwd));
    assert.equal(r.code, 0, r.stderr);
    assert.equal(denied(r), blocked);
    if (blocked) assert.match(r.json.hookSpecificOutput.permissionDecisionReason, /main|гілку/);
  });
}

test('аліас git на main розкривається: `git ci` при alias.ci=commit і `git pub` при alias.pub=!git push — блокує', () => {
  git(['config', 'alias.ci', 'commit -v'], onMain.dir);
  git(['config', 'alias.pub', '!git push origin'], onFeature.dir);
  assert.ok(denied(runHook(HOOK, toolInput('Bash', 'git ci -F msg.txt', onMain.dir))), 'аліас не розкрито');
  assert.ok(denied(runHook(HOOK, toolInput('Bash', 'git pub main', onFeature.dir))), 'аліас-оболонку не розкрито');
  assert.equal(runHook(HOOK, toolInput('Bash', 'git pub p6-agent-hooks', onFeature.dir)).json, undefined);
});

test('на main причина каже, як правильно', () => {
  const r = runHook(HOOK, toolInput('Bash', 'git commit -F msg.txt', onMain.dir));
  assert.match(r.json.hookSpecificOutput.permissionDecisionReason, /git switch -c/);
});

test('зламаний ввід зі згадкою git push — блокує (fail-closed)', () => {
  const r = runHook(HOOK, '{"tool_name":"Bash","tool_input":{"command":"git push"');
  assert.equal(r.code, 2);
  assert.match(r.stderr, /зламався/);
});
