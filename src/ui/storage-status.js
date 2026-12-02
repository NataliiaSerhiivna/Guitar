// Рядок унизу бічної панелі: чи захищене сховище від очищення браузером (M13, ADR-0029).
// Перевірити `persist()` на справжньому Chrome інакше нема як: дозвіл браузер дає сам, без діалогу.
import { h } from './dom.js';
import { messageOf } from './errors.js';

/** @type {Readonly<Record<import('../app/storage-guard.js').StorageProtection, string>>} */
const TEXT = Object.freeze({
  persisted: 'Дані захищені від очищення браузером',
  denied: 'Браузер може очистити дані, коли мало місця',
});

/**
 * Просить захист сховища (StorageGuard) і показує результат у `nav`.
 * @param {import('../app/storage-guard.js').StorageGuardService} storageGuard
 * @param {HTMLElement} nav
 */
export function mountStorageStatus(storageGuard, nav) {
  // Без role=status: рядок з'являється раз під час запуску, озвучувати його як зміну не треба
  // (і екран імпорту має єдиний role=status — e2e/style.spec.js).
  const line = h('p', { className: 'storage-status muted' });
  nav.append(line);
  storageGuard.protect().then(
    (state) => {
      line.textContent = TEXT[state];
      line.dataset.state = state;
    },
    (error) => {
      line.textContent = `Стан сховища невідомий: ${messageOf(error)}`;
      line.dataset.state = 'error';
    },
  );
}
