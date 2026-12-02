// Цифри «до»: інструмент з поточного `tools/` з кодом `src/` іншого коміту (правило 10, П4).
// Запуск: node tools/run-at-commit.mjs <коміт> <tools/скрипт.mjs> [аргументи скрипта…]
// Створює тимчасовий `git worktree` на коміті, копіює туди поточну теку `tools/` (на старому коміті
// інструментів оцінки ще немає) і запускає скрипт з кореня цього репозиторію, тож відносні шляхи до
// фікстур ті самі. Скрипт імпортує `../src/…` відносно себе, тобто домен коміту. Worktree видаляється після прогону.
import { spawnSync } from 'node:child_process';
import { cp, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [commit, script, ...args] = process.argv.slice(2);
if (!commit || !script?.startsWith('tools/')) {
  console.error('Використання: node tools/run-at-commit.mjs <коміт> <tools/скрипт.mjs> [аргументи…]');
  process.exit(2);
}

const git = (/** @type {string[]} */ a) => {
  const r = spawnSync('git', a, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};

const dir = await mkdtemp(join(tmpdir(), 'run-at-commit-'));
git(['worktree', 'add', '--detach', dir, commit]);
let status;
try {
  await cp('tools', join(dir, 'tools'), { recursive: true });
  console.error(`src/ з ${git(['rev-parse', '--short', commit])}, tools/ поточні`);
  status = spawnSync(process.execPath, [join(dir, script), ...args], { stdio: 'inherit' }).status ?? 1;
} finally {
  git(['worktree', 'remove', '--force', dir]);
}
process.exit(status);
