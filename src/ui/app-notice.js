// Повідомлення на весь застосунок над усіма розділами: стан, через який працювати далі не можна
// (БД відкрита в кількох вкладках, ADR-0022). Розділи перемикаються в #app, тож повідомлення живе поза ним.
import { h } from './dom.js';

/**
 * Показує повідомлення згори сторінки. `reload` додає кнопку «Перезавантажити».
 * @param {string} text
 * @param {{ reload?: boolean }} [options]
 * @returns {() => void} прибрати повідомлення
 */
export function showAppNotice(text, { reload = false } = {}) {
  const notice = h(
    'div',
    { className: 'warning app-notice', role: 'alert' },
    h('p', {}, text),
    reload && h('button', { type: 'button', className: 'primary', onclick: () => location.reload() }, 'Перезавантажити'),
  );
  document.body.prepend(notice);
  return () => notice.remove();
}
