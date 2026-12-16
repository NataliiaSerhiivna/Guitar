// Мутаційна перевірка відхиленого правила П5 (ADR-0032): кожна мутація знімка має зламати хоча б один тест
// test/tools/resync-v1.test.js. Запуск: node tools/proto/resync-v1/mutate.mjs (файл відновлюється і при помилці).
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const file = 'tools/proto/resync-v1/listening.js';
const original = readFileSync(file, 'utf8');
const MUTATIONS = [
  ['без злиття в почутому', 'if (recent.at(-1)?.midi === midi) return recent;', ''],
  ['без злиття в табі', 'if (last && last.key === key) last.to = i;\n    else groups', 'groups'],
  ['межа вікна: перескок і на останню подію вікна', 'if (!best || best.end <= limit) return null;', 'if (!best || best.end < limit) return null;'],
  ['рівна відстань — уперед', 'if (!best || d < best.d) best', 'if (!best || d <= best.d) best'],
  ['лише вперед (позаду не шукаємо)', 'const d = Math.abs(end - (cursor - 1));', 'if (end < cursor) continue;\n    const d = Math.abs(end - (cursor - 1));'],
  ['октава в серії', 'groups[g + q].notes.includes(midi)', 'groups[g + q].notes.some((p) => (p - midi) % 12 === 0)'],
  ['без зняття зайвих', 'attempt.extras.slice(0, recent[0].mark)', 'attempt.extras'],
  ['серії на одну ноту коротшої досить', 'run.length === tol.resyncRun ?', 'run.length >= tol.resyncRun - 1 ?'],
  ['прив\'язка й в октавному проході', "how === 'exact' && tol.resyncRun > 0", 'tol.resyncRun > 0'],
  ['позначка зайвих — після цієї ноти', 'return [...recent, { midi, mark: extras }]', 'return [...recent, { midi, mark: extras + 1 }]'],
];
// Переривання (Ctrl+C) теж відновлює знімок: від нього залежать цифри research, розділ 8.
process.on('SIGINT', () => {
  writeFileSync(file, original);
  process.exit(130);
});
let killed = 0;
try {
  for (const [name, from, to] of MUTATIONS) {
    if (!original.includes(from)) { console.log(`?? ${name}: рядка немає`); continue; }
    writeFileSync(file, original.replace(from, to));
    const r = spawnSync(process.execPath, ['--test', 'test/tools/resync-v1.test.js'], { encoding: 'utf8' });
    const fail = /# fail (\d+)/.exec(r.stdout)?.[1];
    const dead = r.status !== 0;
    if (dead) killed += 1;
    console.log(`${dead ? 'вбито ' : 'ВИЖИЛА'} ${name} (падає тестів: ${fail})`);
  }
} finally {
  writeFileSync(file, original);
}
console.log(`${killed}/${MUTATIONS.length}`);
