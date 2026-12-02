// Правила шарів із docs/architecture.md («Правила залежностей»).
// Запуск: npm run depcruise. Що правила справді ловлять порушення,
// перевіряє test/architecture/layers.test.js на навмисно зламаних фікстурах.

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'domain-imports-nothing',
      comment: 'Домен — чисті функції: жодних інших шарів, npm-пакетів чи модулів Node.',
      severity: 'error',
      from: { path: '^src/domain/' },
      to: { pathNot: '^src/domain/' },
    },
    {
      name: 'ports-only-domain',
      comment: 'Порти описують контракти й можуть посилатися лише на моделі домену.',
      severity: 'error',
      from: { path: '^src/ports/' },
      to: { pathNot: '^src/(domain|ports)/' },
    },
    {
      name: 'app-only-domain-and-ports',
      comment: 'Сервіси знають лише домен і порти; конкретні адаптери отримують через DI.',
      severity: 'error',
      from: { path: '^src/app/' },
      to: { pathNot: '^src/(domain|ports|app)/' },
    },
    {
      name: 'adapters-not-to-app-or-ui',
      comment: 'Адаптери реалізують порти і не знають про сервіси та UI.',
      severity: 'error',
      from: { path: '^src/adapters/' },
      to: { path: '^src/(app|ui)/' },
    },
    {
      name: 'ui-only-app',
      comment: 'UI викликає лише сервіси застосунку (ADR-0010: UI без бібліотек).',
      severity: 'error',
      from: { path: '^src/ui/' },
      to: { pathNot: '^src/(ui|app)/' },
    },
    {
      name: 'nobody-imports-main',
      comment: 'src/main.js — точка збирання, її ніхто не імпортує.',
      severity: 'error',
      from: {},
      to: { path: '^src/main\\.js$' },
    },
    {
      name: 'no-circular',
      comment: 'Циклічні залежності заплутують шари.',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'not-to-unresolvable',
      comment: 'Імпорт, який не розв’язується, — помилка, а не попередження.',
      severity: 'error',
      from: {},
      // Виняток — віртуальний модуль vite-plugin-pwa (src/adapters/pwa.js): його створює Vite під час збирання (ADR-0029).
      to: { couldNotResolve: true, pathNot: '^virtual:pwa-register$' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '\\.gitkeep$' },
  },
};
