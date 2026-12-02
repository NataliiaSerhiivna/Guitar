// Розділи застосунку і перемикання між ними з бічної навігації.
// Таблиця «розділ → елемент» (правило 5 CLAUDE.md): новий розділ — новий рядок і кнопка з data-section в index.html.
import { fill } from './dom.js';
import './song-library.js';
import './tuner-view.js';
import './session-journal.js';

/** @type {Readonly<Record<string, string>>} */
const SECTIONS = Object.freeze({ library: 'song-library', tuner: 'tuner-view', journal: 'session-journal' });

/**
 * Під'єднує кнопки навігації з `data-section` і показує перший розділ (бібліотеку).
 * Попередній розділ видаляється з DOM — так тюнер вимикає мікрофон (disconnectedCallback).
 * @param {import('../app/compose.js').Services} services
 * @param {HTMLElement} nav
 * @param {HTMLElement} content
 */
export function mountSections(services, nav, content) {
  const buttons = [...nav.querySelectorAll('button[data-section]')];
  let current = '';

  /** @param {string} id */
  function show(id) {
    // Повторний клік на відкритий розділ нічого не скидає (тюнер не вимикає мікрофон, бібліотека не губить пошук).
    if (id === current) return;
    current = id;
    const element = /** @type {HTMLElement & { services: unknown }} */ (document.createElement(SECTIONS[id]));
    element.services = services;
    fill(content, element);
    for (const button of buttons) {
      if (button.getAttribute('data-section') === id) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
  }

  for (const button of buttons) {
    const id = button.getAttribute('data-section') ?? '';
    if (Object.hasOwn(SECTIONS, id)) button.addEventListener('click', () => show(id));
  }
  show('library');
}
