// Маленький помічник для побудови DOM без innerHTML: текст користувачки (назви пісень) завжди йде
// як textContent, тож розмітка з назви файлу чи пісні не виконується.

/**
 * @param {string} tag
 * @param {Record<string, unknown>} [props] властивості елемента (`className`, `value`, `onclick`…);
 *   ключі з `-` (`aria-label`, `data-*`) ставляться як атрибути
 * @param {...(Node | string | null | undefined | false)} children
 * @returns {HTMLElement}
 */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.includes('-')) el.setAttribute(key, String(value));
    else /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (el))[key] = value;
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child);
  }
  return el;
}

/**
 * Поле з підписом: `<label>Підпис <input></label>` — підпис пов'язаний з полем без id.
 * @param {string} text
 * @param {HTMLElement} control
 */
export const labeled = (text, control) => h('label', { className: 'field' }, h('span', {}, text), control);
