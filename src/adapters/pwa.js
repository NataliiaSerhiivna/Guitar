/// <reference types="vite-plugin-pwa/vanillajs" />
// Service worker застосунку (M13, ADR-0029): реєстрація через `virtual:pwa-register` з vite-plugin-pwa
// (усередині — workbox-window). Сам SW генерує плагін під час збірки; у dev модуль — заглушка, SW немає.
//
// Порт AppUpdater потрібен сервісам ще до реєстрації (compose), а колбеки реєстрації — сервісам (UI), тож
// адаптер двокроковий: `updater` одразу, `register` — після compose у src/main.js.
import { registerSW } from 'virtual:pwa-register';

export function createServiceWorkerUpdates() {
  /** @type {(reloadPage?: boolean) => Promise<void>} */
  let skipWaiting = async () => {};
  return {
    /** @type {import('../ports/system.js').AppUpdater} */
    updater: {
      // Нова версія стає активною; сторінку перезавантажує не плагін, а `onControlling` (через сервіс AppUpdate).
      activate: () => skipWaiting(),
      reload: () => location.reload(),
    },
    /**
     * Реєструє SW. `onNeedRefresh` — нова версія завантажилася й чекає «Оновити»; `onControlling` — нова версія
     * вже керує сторінкою (натиснули «Оновити» тут чи в іншій вкладці). Без `onNeedReload` плагін перезавантажив
     * би сторінку сам — посеред запису.
     * @param {{ onNeedRefresh: () => void, onControlling: () => void }} handlers
     */
    register({ onNeedRefresh, onControlling }) {
      skipWaiting = registerSW({ immediate: true, onNeedRefresh, onNeedReload: onControlling });
    },
  };
}
