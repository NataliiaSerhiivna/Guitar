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
  el.append(...children.filter(isChild));
  return el;
}

/** @typedef {Node | string | null | undefined | false} Child */

/** @param {Child} child @returns {child is Node | string} */
const isChild = (child) => child !== null && child !== undefined && child !== false;

/**
 * Замінює вміст елемента, відкидаючи відсутні частини, як `h()`. Нативний `replaceChildren` зробив би
 * з `null` текст «null» (баги П2 і `/code-review` M12), тож UI замінює вміст лише через `fill`.
 * @template {Element | ShadowRoot} T
 * @param {T} el
 * @param {...Child} children
 * @returns {T}
 */
export function fill(el, ...children) {
  el.replaceChildren(...children.filter(isChild));
  return el;
}

/**
 * Поле з підписом: `<label>Підпис <input></label>` — підпис пов'язаний з полем без id.
 * @param {string} text
 * @param {HTMLElement} control
 */
export const labeled = (text, control) => h('label', { className: 'field' }, h('span', {}, text), control);
