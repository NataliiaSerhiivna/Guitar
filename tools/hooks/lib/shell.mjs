// Розбір командного рядка Bash / PowerShell настільки, наскільки це потрібно хукам git:
// поділ на прості команди за операторами, лапки, коментарі, here-doc і here-string, вкладені оболонки
// (`bash -c`, `powershell -Command`, `cmd /c`, `Invoke-Expression`), аліаси git, тека виконання.
// Це не повний інтерпретатор: змінних і підстановок не розкриває. Хуки, що на нього спираються,
// у сумнівних випадках блокують, а не пропускають (див. git-*.mjs).

/** @typedef {'bash' | 'powershell'} Dialect */
/** @typedef {{ text: string, quoted: boolean, op?: boolean }} Token */
/** @typedef {Token[]} Segment */

/** Оператори, що розділяють прості команди. Довші — першими. Дужки лишаються окремим сегментом (`op`). */
const SEPARATORS = ['&&', '||', ';', '|', '&', '\n', '(', ')', '{', '}'];
const SCOPE_OPERATORS = new Set(['(', ')']);

/**
 * Екранування за діалектом: у Bash — `\`, у PowerShell — `` ` `` (а `\` — звичайний символ шляху).
 * @type {Record<Dialect, { inDouble: (ch: string, next: string) => boolean, bare: (ch: string, next: string) => boolean }>}
 */
const ESCAPES = {
  bash: {
    inDouble: (ch, next) => ch === '\\' && '"\\$`'.includes(next),
    bare: (ch, next) => ch === '\\' && next !== '\n' && next !== '\r',
  },
  powershell: {
    inDouble: (ch) => ch === '`',
    bare: (ch, next) => ch === '`' && next !== '\n' && next !== '\r',
  },
};

/**
 * Ділить команду на прості команди (сегменти) зі словами. Лапки знімаються; текст у лапках
 * не розділяється операторами. Коментар `#` (на початку слова, поза лапками) — до кінця рядка.
 * Тіло here-string PowerShell (`@'…'@`) — одне слово; тіло here-doc (`<<EOF`) — stdin, тож пропускається.
 * @param {string} command
 * @param {Dialect} [dialect]
 * @returns {Segment[]}
 */
export function splitCommands(command, dialect = 'bash') {
  const escapes = ESCAPES[dialect];
  /** @type {Segment[]} */
  const segments = [];
  /** @type {Segment} */
  let current = [];
  let word = '';
  let inWord = false;
  let quoted = false;
  /** @type {string[]} */
  const pendingHeredocs = [];

  const endWord = () => {
    if (inWord) current.push({ text: word, quoted });
    word = '';
    inWord = false;
    quoted = false;
  };
  const endSegment = () => {
    endWord();
    if (current.length > 0) segments.push(current);
    current = [];
  };

  let i = 0;
  while (i < command.length) {
    const ch = command[i];
    const next = command[i + 1] ?? '';

    // here-string PowerShell: @'…'@ або @"…"@ — закриття на початку рядка.
    if (dialect === 'powershell' && !inWord && ch === '@' && (next === "'" || next === '"')) {
      const close = command.indexOf(`\n${next}@`, i + 2);
      const end = close === -1 ? command.length : close;
      word = command.slice(i + 2, end).replace(/^\r?\n/, '');
      inWord = true;
      quoted = true;
      i = close === -1 ? command.length : close + 3;
      continue;
    }

    // Коментар: Bash і PowerShell — `#` на початку слова; блоковий `<# … #>` у PowerShell.
    if (!inWord && ch === '#') {
      const nl = command.indexOf('\n', i);
      i = nl === -1 ? command.length : nl;
      continue;
    }
    if (dialect === 'powershell' && !inWord && command.startsWith('<#', i)) {
      const close = command.indexOf('#>', i + 2);
      i = close === -1 ? command.length : close + 2;
      continue;
    }

    if (ch === "'") {
      const close = command.indexOf("'", i + 1);
      const end = close === -1 ? command.length : close;
      word += command.slice(i + 1, end);
      inWord = true;
      quoted = true;
      i = end + 1;
      continue;
    }

    if (ch === '"') {
      let j = i + 1;
      while (j < command.length && command[j] !== '"') {
        if (j + 1 < command.length && escapes.inDouble(command[j], command[j + 1])) {
          word += command[j + 1];
          j += 2;
          continue;
        }
        word += command[j];
        j += 1;
      }
      inWord = true;
      quoted = true;
      i = j + 1;
      continue;
    }

    // here-doc: <<EOF, <<-EOF, <<'EOF', <<"EOF"; тіло пропускаємо після кінця рядка.
    if (dialect === 'bash' && command.startsWith('<<', i) && command[i + 2] !== '<') {
      const m = /^<<-?\s*(['"]?)([A-Za-z_][\w-]*)\1/.exec(command.slice(i));
      if (m) {
        endWord();
        pendingHeredocs.push(m[2]);
        i += m[0].length;
        continue;
      }
    }

    const sep = SEPARATORS.find((s) => command.startsWith(s, i));
    if (sep) {
      endSegment();
      if (SCOPE_OPERATORS.has(sep)) segments.push([{ text: sep, quoted: false, op: true }]);
      i += sep.length;
      if (sep === '\n' && pendingHeredocs.length > 0) i = skipHeredocBodies(command, i, pendingHeredocs.splice(0));
      continue;
    }

    if (ch === ' ' || ch === '\t' || ch === '\r') {
      endWord();
      i += 1;
      continue;
    }

    // Продовження рядка: \ у Bash, ` у PowerShell перед кінцем рядка.
    const continuation = dialect === 'bash' ? '\\' : '`';
    if (ch === continuation && (next === '\n' || command.startsWith('\r\n', i + 1))) {
      endWord();
      i += next === '\n' ? 2 : 3;
      continue;
    }

    if (i + 1 < command.length && escapes.bare(ch, next)) {
      word += next;
      inWord = true;
      i += 2;
      continue;
    }

    word += ch;
    inWord = true;
    i += 1;
  }
  endSegment();
  return segments;
}

/**
 * Пропускає тіла here-doc, що починаються з позиції `start`.
 * @param {string} command
 * @param {number} start
 * @param {string[]} delimiters
 * @returns {number} позиція після останнього роздільника
 */
function skipHeredocBodies(command, start, delimiters) {
  let pos = start;
  for (const delimiter of delimiters) {
    while (pos < command.length) {
      const nl = command.indexOf('\n', pos);
      const lineEnd = nl === -1 ? command.length : nl;
      const line = command.slice(pos, lineEnd).trim();
      pos = nl === -1 ? command.length : nl + 1;
      if (line === delimiter) break;
    }
  }
  return pos;
}

/** Слова, після яких іде сама команда (обгортки й ключові слова), і присвоєння `X=1`. */
const WRAPPERS = new Set(['env', 'command', 'exec', 'time', 'nohup', 'sudo', '.', 'call', 'if', 'then', 'else', 'elif', 'do', 'while', 'until', '!']);
const ASSIGNMENT = /^([A-Za-z_]\w*)=(.*)$/s;

/**
 * Скільки слів на початку сегмента — обгортки й присвоєння, і які змінні середовища вони задають.
 * @param {Segment} segment
 */
function commandStart(segment) {
  /** @type {Record<string, string>} */
  const env = {};
  let i = 0;
  while (i < segment.length) {
    // Присвоєння зі значенням у лапках (`GIT_DIR="…"`) — теж присвоєння; обгортка в лапках — ні.
    const assignment = ASSIGNMENT.exec(segment[i].text);
    if (assignment) env[assignment[1]] = assignment[2];
    else if (segment[i].quoted || !WRAPPERS.has(segment[i].text)) break;
    i += 1;
  }
  return { index: i, env };
}

/**
 * Вкладені оболонки: команда → опції, після яких іде текст іншої команди, і її діалект.
 * Для `cmd /c` і `Invoke-Expression` команда — решта слів.
 * @type {Record<string, { flags: string[] | null, dialect: Dialect }>}
 */
const NESTED_SHELLS = {
  bash: { flags: ['-c', '-lc', '-ic'], dialect: 'bash' },
  sh: { flags: ['-c'], dialect: 'bash' },
  zsh: { flags: ['-c'], dialect: 'bash' },
  powershell: { flags: ['-command', '-c'], dialect: 'powershell' },
  pwsh: { flags: ['-command', '-c'], dialect: 'powershell' },
  cmd: { flags: ['/c', '/k'], dialect: 'powershell' },
  'invoke-expression': { flags: null, dialect: 'powershell' },
  iex: { flags: null, dialect: 'powershell' },
};

/**
 * Якщо сегмент запускає іншу оболонку з текстом команди — повертає цей текст і діалект.
 * @param {Segment} segment
 * @returns {{ command: string, dialect: Dialect } | undefined}
 */
export function parseNestedShell(segment) {
  const { index } = commandStart(segment);
  if (index >= segment.length) return undefined;
  const name = executableName(segment[index].text);
  const nested = NESTED_SHELLS[name];
  if (!nested) return undefined;
  const rest = segment.slice(index + 1);
  if (nested.flags === null) return { command: rest.map((t) => t.text).join(' '), dialect: nested.dialect };
  const at = rest.findIndex((t) => nested.flags?.includes(t.text.toLowerCase()));
  if (at === -1) return undefined;
  return { command: rest.slice(at + 1).map((t) => t.text).join(' '), dialect: nested.dialect };
}

/** Глобальні опції git, що беруть значення наступним словом. */
const GIT_OPTIONS_WITH_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env']);
/** Глобальні опції git, що змінюють репозиторій, — їх треба передати й у перевірку гілки. */
const GIT_REPO_OPTIONS = new Set(['--git-dir', '--work-tree']);
/** Змінні середовища, що змінюють репозиторій. */
const GIT_REPO_ENV = ['GIT_DIR', 'GIT_WORK_TREE'];

/**
 * @typedef {object} GitCall
 * @property {string} subcommand  `commit`, `push`, …
 * @property {string[]} args      слова після підкоманди
 * @property {string[]} chdirs    значення `-C` по порядку
 * @property {string[]} repoArgs  `--git-dir=…`, `--work-tree=…` для перевірки гілки в тому самому репозиторії
 * @property {Record<string, string>} repoEnv  GIT_DIR, GIT_WORK_TREE з присвоєнь перед командою
 */

/**
 * Якщо сегмент — виклик git, повертає його розбір.
 * @param {Segment} segment
 * @returns {GitCall | undefined}
 */
export function parseGitCall(segment) {
  const { index, env } = commandStart(segment);
  let i = index;
  if (i >= segment.length || executableName(segment[i].text) !== 'git') return undefined;
  i += 1;
  /** @type {string[]} */
  const chdirs = [];
  /** @type {string[]} */
  const repoArgs = [];
  while (i < segment.length && segment[i].text.startsWith('-')) {
    const opt = segment[i].text;
    const name = opt.split('=')[0];
    if (GIT_REPO_OPTIONS.has(name)) repoArgs.push(opt.includes('=') ? opt : `${opt}=${segment[i + 1]?.text ?? ''}`);
    if (GIT_OPTIONS_WITH_VALUE.has(opt)) {
      if (opt === '-C' && i + 1 < segment.length) chdirs.push(segment[i + 1].text);
      i += 2;
    } else {
      i += 1;
    }
  }
  if (i >= segment.length) return undefined;
  /** @type {Record<string, string>} */
  const repoEnv = {};
  for (const key of GIT_REPO_ENV) if (key in env) repoEnv[key] = env[key];
  return { subcommand: segment[i].text, args: segment.slice(i + 1).map((t) => t.text), chdirs, repoArgs, repoEnv };
}

/**
 * `git`, `git.exe`, `/usr/bin/git`, `C:\Program Files\Git\cmd\git.exe` → `git`.
 * @param {string} word
 */
function executableName(word) {
  return (word.split(/[\\/]/).pop() ?? '').toLowerCase().replace(/\.exe$/, '');
}

/**
 * Команди зміни теки: що робить кожна зі стеком тек (`pushd`/`popd` у Bash і PowerShell).
 * @type {Record<string, 'cd' | 'push' | 'pop'>}
 */
const DIR_COMMANDS = {
  cd: 'cd',
  chdir: 'cd',
  'set-location': 'cd',
  sl: 'cd',
  pushd: 'push',
  'push-location': 'push',
  popd: 'pop',
  'pop-location': 'pop',
};

/**
 * Якщо сегмент змінює теку, повертає дію і нову теку як написано.
 * @param {Segment} segment
 * @returns {{ action: 'cd' | 'push' | 'pop', target: string } | undefined}
 */
export function parseChdir(segment) {
  const action = segment.length > 0 ? DIR_COMMANDS[segment[0].text.toLowerCase()] : undefined;
  if (!action) return undefined;
  const target = segment.slice(1).find((t) => !/^-(Path|LiteralPath)$/i.test(t.text) && !(t.text.startsWith('-') && !t.quoted && t.text !== '-'));
  return { action, target: target?.text ?? '~' };
}

/**
 * @typedef {object} GitCallsOptions
 * @property {string} cwd
 * @property {Dialect} dialect
 * @property {(base: string, rel: string) => string} resolve
 * @property {string} home
 * @property {(dir: string, name: string) => string | undefined} [aliasOf] значення `alias.<name>` у репозиторії теки
 */

/** Найуживаніші вбудовані підкоманди: їх не можна перевизначити аліасом, тож git config не питаємо. */
const GIT_BUILTINS = new Set(['commit', 'push', 'status', 'diff', 'log', 'add', 'show', 'switch', 'checkout', 'branch', 'fetch', 'pull', 'merge', 'rebase', 'stash', 'rev-parse', 'restore', 'reset', 'rm', 'mv', 'tag', 'init', 'clone', 'config', 'worktree', 'grep', 'ls-files', 'remote', 'blame', 'symbolic-ref']);
const MAX_NESTING = 5;

/**
 * Усі виклики git у команді разом із текою, у якій кожен виконається: `cd`, `pushd`/`popd`, підоболонка
 * `( … )` у Bash, `git -C`. Вкладені оболонки й аліаси git розкриваються.
 * Теку, яку не можна визначити без інтерпретатора (`$VAR`, `%VAR%`, `cd -`, порожній стек), позначено `undefined`.
 * @param {string} command
 * @param {GitCallsOptions} options
 * @returns {{ call: GitCall, dir: string | undefined }[]}
 */
export function gitCalls(command, options) {
  /** @type {{ call: GitCall, dir: string | undefined }[]} */
  const result = [];
  collect(command, options.dialect, options.cwd, options, result, 0);
  return result;
}

/**
 * @param {string} command
 * @param {Dialect} dialect
 * @param {string | undefined} cwd
 * @param {GitCallsOptions} options
 * @param {{ call: GitCall, dir: string | undefined }[]} result
 * @param {number} depth
 */
function collect(command, dialect, cwd, options, result, depth) {
  if (depth > MAX_NESTING) throw new Error('забагато вкладених оболонок або аліасів');
  const { resolve, home } = options;
  /** @type {string | undefined} */
  let dir = cwd;
  /** @type {(string | undefined)[]} теки до підоболонок `(` у Bash */
  const scopes = [];
  /** @type {(string | undefined)[]} стек pushd */
  const pushed = [];
  for (const segment of splitCommands(command, dialect)) {
    if (segment[0].op) {
      // У Bash `( … )` — підоболонка: `cd` усередині не діє після `)`. У PowerShell дужки теки не відновлюють.
      if (dialect === 'bash' && segment[0].text === '(') scopes.push(dir);
      if (dialect === 'bash' && segment[0].text === ')') dir = scopes.length > 0 ? scopes.pop() : undefined;
      continue;
    }
    const chdir = parseChdir(segment);
    if (chdir) {
      if (chdir.action === 'push') pushed.push(dir);
      dir = chdir.action === 'pop' ? (pushed.length > 0 ? pushed.pop() : undefined) : resolveDir(dir, chdir.target, resolve, home);
      continue;
    }
    const nested = parseNestedShell(segment);
    if (nested) {
      collect(nested.command, nested.dialect, dir, options, result, depth + 1);
      continue;
    }
    const call = parseGitCall(segment);
    if (!call) continue;
    /** @type {string | undefined} */
    let callDir = dir;
    for (const c of call.chdirs) callDir = resolveDir(callDir, c, resolve, home);
    const alias = callDir !== undefined && options.aliasOf && !GIT_BUILTINS.has(call.subcommand) ? options.aliasOf(callDir, call.subcommand) : undefined;
    if (alias === undefined) {
      result.push({ call, dir: callDir });
    } else if (alias.startsWith('!')) {
      // Аліас-оболонка: git виконує його через sh з аргументами в кінці.
      collect(`${alias.slice(1)} ${call.args.join(' ')}`, 'bash', callDir, options, result, depth + 1);
    } else {
      const expanded = splitCommands(alias, 'bash')[0] ?? [];
      const [subcommand, ...aliasArgs] = expanded.map((t) => t.text);
      result.push({ call: { ...call, subcommand, args: [...aliasArgs, ...call.args] }, dir: callDir });
    }
  }
}

/**
 * @param {string | undefined} base
 * @param {string} target
 * @param {(base: string, rel: string) => string} resolve
 * @param {string} home
 * @returns {string | undefined}
 */
function resolveDir(base, target, resolve, home) {
  if (base === undefined || target === '-' || /[$%]/.test(target)) return undefined;
  if (target === '~' || target.startsWith('~/') || target.startsWith('~\\')) return resolve(home, target.slice(2));
  // Git Bash: /c/Users/... → C:/Users/...
  const msys = /^\/([a-zA-Z])(\/.*)?$/.exec(target);
  if (msys && process.platform === 'win32') return `${msys[1].toUpperCase()}:${msys[2] ?? '/'}`;
  return resolve(base, target);
}
