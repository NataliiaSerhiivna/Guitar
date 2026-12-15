// Правила для команд git, які забезпечують хуки (CLAUDE.md, розділ «Команди», і гілка main).
// Чисті функції: на вхід — розібрані аргументи, на вихід — причина заборони або undefined.
// Правила — таблиці `{ when, reason }`, а не ланцюжки if (CLAUDE.md, правило 5).

/**
 * @typedef {'inline' | 'file' | 'reuse' | 'editor'} SourceKind
 * inline — текст в аргументі; file — файл або `-` (stdin); reuse — повідомлення іншого коміту без редактора;
 * editor — git відкриє редактор (шаблон, `-c`/`--reedit-message`).
 */

/** Короткі опції `git commit`, що беруть значення (злите `-Fmsg` або наступним словом). @type {Record<string, SourceKind>} */
const SHORT_WITH_VALUE = { m: 'inline', F: 'file', C: 'reuse', c: 'editor', t: 'editor' };
/** Короткі опції з необов'язковим злитим значенням: решта слова — значення, не прапорці. */
const SHORT_OPTIONAL_ATTACHED = new Set(['S', 'u']);
/** Довгі опції `git commit`, що визначають джерело повідомлення. @type {Record<string, SourceKind>} */
const LONG_WITH_VALUE = { '--message': 'inline', '--file': 'file', '--reuse-message': 'reuse', '--reedit-message': 'editor', '--template': 'editor' };
/** Довгі опції з обов'язковим значенням наступним словом, що не стосуються повідомлення. */
const LONG_OTHER_WITH_VALUE = new Set(['--author', '--date', '--cleanup', '--pathspec-from-file', '--trailer', '--squash']);

/**
 * @typedef {object} MessageSources
 * @property {boolean} inline   `-m`, `--message`
 * @property {boolean} stdin    `-F -`, `--file=-`
 * @property {boolean} file     `-F <файл>`
 * @property {boolean} noEditor `-C`, `--no-edit`, `--fixup`: git сам має повідомлення
 * @property {boolean} editor   `-e`/`--edit` (якщо після нього немає `--no-edit`), `-c`, `-t`: відкриється редактор
 */

/**
 * Що кожне джерело повідомлення робить зі знайденим.
 * @type {Record<SourceKind, (found: MessageSources, value: string | undefined) => void>}
 */
const RECORD_SOURCE = {
  inline: (found) => {
    found.inline = true;
  },
  file: (found, value) => {
    if (value === '-') found.stdin = true;
    else found.file = true;
  },
  reuse: (found) => {
    found.noEditor = true;
  },
  editor: (found) => {
    found.editor = true;
  },
};

/**
 * Довгі прапорці без значення, що вмикають чи вимикають редактор.
 * @type {Record<string, (found: MessageSources) => void>}
 */
const LONG_FLAGS = {
  '--edit': (found) => {
    found.editor = true;
  },
  '--no-edit': (found) => {
    found.editor = false;
    found.noEditor = true;
  },
  '--fixup': (found) => {
    found.noEditor = true;
  },
};

/**
 * Звідки `git commit` бере повідомлення.
 * @param {string[]} args аргументи після `commit`
 * @returns {MessageSources}
 */
export function messageSources(args) {
  /** @type {MessageSources} */
  const found = { inline: false, stdin: false, file: false, noEditor: false, editor: false };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--') break;
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      const name = eq === -1 ? arg : arg.slice(0, eq);
      const kind = Object.hasOwn(LONG_WITH_VALUE, name) ? LONG_WITH_VALUE[name] : undefined;
      if (kind) {
        RECORD_SOURCE[kind](found, eq === -1 ? args[(i += 1)] : arg.slice(eq + 1));
      } else if (Object.hasOwn(LONG_FLAGS, name)) {
        LONG_FLAGS[name](found);
        if (name === '--fixup' && eq === -1) i += 1;
      } else if (LONG_OTHER_WITH_VALUE.has(name) && eq === -1) {
        i += 1;
      }
      continue;
    }
    if (arg.startsWith('-') && arg.length > 1) {
      for (let k = 1; k < arg.length; k += 1) {
        const flag = arg[k];
        if (flag === 'e') found.editor = true;
        const kind = Object.hasOwn(SHORT_WITH_VALUE, flag) ? SHORT_WITH_VALUE[flag] : undefined;
        if (kind) {
          const attached = arg.slice(k + 1);
          RECORD_SOURCE[kind](found, attached !== '' ? attached : args[(i += 1)]);
          break;
        }
        if (SHORT_OPTIONAL_ATTACHED.has(flag)) break;
      }
    }
  }
  return found;
}

const HOW = 'Правильно: запиши повідомлення у файл (наприклад, у scratchpad) і виконай `git commit -F <шлях до файлу>`.';

/**
 * Таблиця правил повідомлення коміту: перше, що спрацювало, — причина заборони.
 * @type {{ when: (s: MessageSources) => boolean, reason: string }[]}
 */
const COMMIT_MESSAGE_RULES = [
  {
    when: (s) => s.inline,
    reason: `Заборонено \`git commit -m\`: багаторядкове повідомлення в -m PowerShell передає неправильно (CLAUDE.md, розділ «Команди»). ${HOW}`,
  },
  {
    when: (s) => s.stdin,
    reason: `Заборонено \`git commit -F -\`: у M12 PowerShell передав here-string так, що git сприйняв текст як шлях до файлу (CLAUDE.md, розділ «Команди»). ${HOW}`,
  },
  {
    when: (s) => s.editor,
    reason: `Заборонено \`git commit\` з -e / --edit / -c / -t: git відкриє редактор, і агент зависне. ${HOW}`,
  },
  {
    when: (s) => !s.file && !s.noEditor,
    reason: `Заборонено \`git commit\` без -F: git відкриє редактор, і агент зависне. ${HOW}`,
  },
];

/**
 * @param {string[]} args аргументи після `commit`
 * @returns {string | undefined}
 */
export function commitMessageProblem(args) {
  const sources = messageSources(args);
  return COMMIT_MESSAGE_RULES.find((rule) => rule.when(sources))?.reason;
}

/** Гілка, у яку агентові не можна комітити й пушити. */
export const PROTECTED_BRANCH = 'main';

/** Опції `git push`, що беруть значення наступним словом. */
const PUSH_OPTIONS_WITH_VALUE = new Set(['-o', '--push-option', '--repo', '--receive-pack', '--exec']);
/** Опції `git push`, що пушать усі гілки, а отже й main. */
const PUSH_ALL = new Set(['--all', '--mirror', '--branches']);

/**
 * Куди пише `git push`: імена гілок-призначень з явних refspec. Порожньо — поточна гілка за push.default.
 * @param {string[]} args аргументи після `push`
 * @returns {{ all: boolean, destinations: string[] }}
 */
export function pushTargets(args) {
  /** @type {string[]} */
  const positional = [];
  let all = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--') {
      positional.push(...args.slice(i + 1));
      break;
    }
    if (arg.startsWith('-')) {
      if (PUSH_ALL.has(arg)) all = true;
      if (PUSH_OPTIONS_WITH_VALUE.has(arg)) i += 1;
      continue;
    }
    positional.push(arg);
  }
  const destinations = positional.slice(1).map((refspec) => {
    const spec = refspec.replace(/^\+/, '');
    const colon = spec.lastIndexOf(':');
    const dest = colon === -1 ? spec : spec.slice(colon + 1);
    return dest.replace(/^refs\/heads\//, '');
  });
  return { all, destinations };
}

/**
 * @typedef {object} BranchContext
 * @property {'commit' | 'push'} subcommand
 * @property {string[]} args
 * @property {string | undefined} branch поточна гілка; undefined — не вдалося визначити
 */

const SWITCH_HOW = `Створи гілку модуля (\`git switch -c <назва>\`) окремою командою і працюй у ній; у ${PROTECTED_BRANCH} — лише злиття людиною.`;

/**
 * Таблиця правил гілки: перше, що спрацювало, — причина заборони.
 * @type {{ when: (c: BranchContext) => boolean, reason: (c: BranchContext) => string }[]}
 */
const BRANCH_RULES = [
  {
    when: (c) => c.branch === undefined,
    reason: (c) =>
      `Не вдалося визначити поточну гілку для \`git ${c.subcommand}\` (тека задана змінною, \`cd -\`, \`popd\` без \`pushd\` або ще не існує), тому команду заблоковано. Виконай \`cd\` окремою командою.`,
  },
  {
    when: (c) => c.branch === PROTECTED_BRANCH,
    reason: (c) => `Заборонено \`git ${c.subcommand}\` на гілці ${PROTECTED_BRANCH}. ${SWITCH_HOW}`,
  },
  {
    when: (c) => c.subcommand === 'push' && pushTargets(c.args).all,
    reason: () => `Заборонено \`git push\` усіх гілок: так пушиться й ${PROTECTED_BRANCH}. Пуш лише поточної гілки.`,
  },
  {
    when: (c) => c.subcommand === 'push' && pushTargets(c.args).destinations.includes(PROTECTED_BRANCH),
    reason: () => `Заборонено \`git push\` у ${PROTECTED_BRANCH} з іншої гілки. ${SWITCH_HOW}`,
  },
];

/**
 * @param {'commit' | 'push'} subcommand
 * @param {string[]} args
 * @param {string | undefined} branch поточна гілка; undefined — не вдалося визначити
 * @returns {string | undefined}
 */
export function protectedBranchProblem(subcommand, args, branch) {
  const context = { subcommand, args, branch };
  return BRANCH_RULES.find((rule) => rule.when(context))?.reason(context);
}
