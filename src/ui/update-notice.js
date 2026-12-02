// Повідомлення про нову версію застосунку (M13, ADR-0029). Живе поза розділами (як app-notice.js): «Оновити»
// має бути видно з будь-якого розділу. Чекати кінця запису (тут і в інших вкладках), не натискати двічі й
// помітити, що оновлення застрягло, вміє сервіс AppUpdate; тут — лише тексти.
import { h } from './dom.js';
import { messageOf } from './errors.js';

const TEXT = Object.freeze({
  available: 'Доступна нова версія застосунку.',
  waitRecording: 'Оновлення почнеться, щойно завершиться запис.',
  updating: 'Оновлюю…',
  stuck: 'Оновлення не завершилося само. Перезавантажте сторінку вручну.',
  reloadAfterRecording: 'Застосунок оновлено. Сторінка перезавантажиться, щойно завершиться запис.',
});

/** @param {string} text @param {...HTMLElement} actions */
function notice(text, ...actions) {
  document.querySelector('.update-notice')?.remove();
  const p = h('p', {}, text);
  document.body.prepend(h('div', { className: 'warning app-notice update-notice', role: 'status' }, p, ...actions));
  return p;
}

/**
 * Нова версія завантажилася й чекає: повідомлення з кнопкою «Оновити».
 * @param {import('../app/app-update.js').AppUpdateService} appUpdate
 */
export function showUpdateAvailable(appUpdate) {
  if (document.querySelector('.update-notice')) return;
  const button = /** @type {HTMLButtonElement} */ (h('button', { type: 'button', className: 'primary' }, 'Оновити'));
  const text = notice(TEXT.available, button);
  button.addEventListener('click', async () => {
    button.disabled = true;
    text.textContent = TEXT.updating;
    try {
      await appUpdate.activate({
        onWait: () => (text.textContent = TEXT.waitRecording),
        onStuck: () => notice(TEXT.stuck, h('button', { type: 'button', className: 'primary', onclick: () => location.reload() }, 'Перезавантажити')),
      });
    } catch (error) {
      text.textContent = `Оновити не вдалося: ${messageOf(error)}`;
      button.disabled = false;
    }
  });
}

/**
 * Нова версія вже керує сторінкою: перезавантажити, щойно запису немає; поки він іде — сказати про це.
 * @param {import('../app/app-update.js').AppUpdateService} appUpdate
 */
export function reloadWhenIdle(appUpdate) {
  appUpdate.reload({ onWait: () => notice(TEXT.reloadAfterRecording) });
}
