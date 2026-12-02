import js from '@eslint/js';
import globals from 'globals';

// Шари, що мають працювати в Node без браузера: лише вбудовані об'єкти мови.
// dependency-cruiser бачить імпорти, але не глобальні змінні (window, document, process),
// тому заборону браузерних і Node API для цих шарів забезпечує no-undef.
const PURE_LAYERS = ['src/domain/**/*.js', 'src/ports/**/*.js', 'src/app/**/*.js'];
const BROWSER_CODE = ['src/adapters/**/*.js', 'src/ui/**/*.js', 'src/main.js'];

export default [
  {
    ignores: ['dist/', 'coverage/', 'playwright-report/', 'test-results/', 'test/fixtures/'],
  },
  js.configs.recommended,
  {
    files: PURE_LAYERS,
    languageOptions: { globals: {} },
    rules: {
      // globalThis — вбудований об'єкт ES, тож no-undef пропускає globalThis.window / globalThis.process.
      'no-restricted-globals': [
        'error',
        { name: 'globalThis', message: 'domain/ports/app не звертаються до середовища; потрібне — через порт.' },
      ],
    },
  },
  {
    files: BROWSER_CODE,
    languageOptions: { globals: globals.browser },
  },
  {
    // replaceChildren(null) показує текст «null» (баги П2 і M12): у UI вміст замінює лише fill() з dom.js.
    files: ['src/ui/**/*.js'],
    ignores: ['src/ui/dom.js'],
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: "CallExpression[callee.property.name='replaceChildren']", message: 'Використайте fill() з ./dom.js: він відкидає null/undefined/false.' },
      ],
    },
  },
  {
    // AudioWorklet має власну глобальну область: registerProcessor, sampleRate, currentTime, без window/document.
    files: ['src/adapters/**/*-worklet.js'],
    languageOptions: { globals: globals.audioWorklet },
  },
  {
    files: ['test/**/*.js', 'e2e/**/*.js', '*.config.js', 'tools/**/*.mjs'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['**/*.cjs'],
    languageOptions: { sourceType: 'commonjs', globals: globals.node },
  },
];
