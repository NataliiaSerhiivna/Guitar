// Оновлення застосунку (M13, ADR-0029). Нова версія вмикається лише кнопкою «Оновити», і ні вмикання, ні
// перезавантаження не відбувається посеред запису (M12): перезавантаження обірвало б його.
//
// Кроків два, бо вкладок може бути кілька: «Оновити» в одній вмикає нову версію для всіх, і кожна вкладка
// отримує «нова версія керує сторінкою» → `reload`. Тому:
// - `activate` чекає, поки запису немає в ЖОДНІЙ вкладці (позначки «живий» Web Locks, ADR-0028): нова версія
//   перезавантажила б і ту, що пише;
// - `reload` чекає кінця запису лише в цій вкладці (на випадок, коли нову версію ввімкнули в обхід `activate`:
//   стара вкладка, інший браузерний механізм).
// Після `activate` сторінку перезавантажує подія від SW; якщо її немає за `STUCK_MS`, — `onStuck`
// («перезавантажте вручну»): інакше повідомлення висіло б «Оновлюю…» вічно (`/code-review` M13).

/** Скільки чекати, поки нова версія візьме сторінку під контроль, мс. У нормі — менше секунди. */
export const STUCK_MS = 10_000;

/**
 * @typedef {{ onWait?: () => void, onStuck?: () => void }} UpdateCallbacks
 * `onWait` — запис іде, оновлення почнеться після нього; `onStuck` — нова версія ввімкнена, але сторінку так і
 * не перезавантажено (лише для `activate`).
 */

/**
 * @param {{
 *   record: { busy(): boolean, idle(): Promise<void>, busyAnywhere(): Promise<boolean>, idleAnywhere(): Promise<void> },
 *   updater: import('../ports/system.js').AppUpdater,
 *   timer: import('../ports/system.js').Timer,
 * }} deps
 */
export function createAppUpdate({ record, updater, timer }) {
  /**
   * Спільне очікування для всіх одночасних викликів: кожен отримує свій `onWait` (`/code-review` M13).
   * @param {() => Promise<boolean>} isBusy
   * @param {() => Promise<void>} untilIdle
   */
  function waiting(isBusy, untilIdle) {
    /** @type {Set<() => void>} */
    const listeners = new Set();
    let waited = false;
    const done = (async () => {
      // Після `untilIdle` запис міг початися знову (кнопка «Записати» в ту саму мить) — тому цикл.
      while (await isBusy()) {
        if (!waited) {
          waited = true;
          for (const notify of listeners) notify();
        }
        await untilIdle();
      }
    })();
    return {
      done,
      /** @param {(() => void) | undefined} onWait */
      listen(onWait) {
        if (!onWait) return;
        if (waited) onWait();
        else listeners.add(onWait);
      },
    };
  }

  /** @type {{ promise: Promise<void>, listen(onWait: (() => void) | undefined): void, stuck: Set<() => void> } | null} */
  let activating = null;
  /** @type {{ promise: Promise<void>, listen(onWait: (() => void) | undefined): void } | null} */
  let reloading = null;

  return {
    /**
     * «Оновити»: дочекатися, поки запису немає в жодній вкладці, і ввімкнути нову версію. Повторні й одночасні
     * натискання — один виклик `updater.activate` (CLAUDE.md, правило 11). Невдача дозволяє спробувати ще раз.
     * @param {UpdateCallbacks} [callbacks]
     * @returns {Promise<void>}
     */
    activate({ onWait, onStuck } = {}) {
      if (!activating) {
        const wait = waiting(() => record.busyAnywhere(), () => record.idleAnywhere());
        /** @type {Set<() => void>} */
        const stuck = new Set();
        const promise = wait.done
          .then(() => updater.activate())
          .then(() => {
            // Не чекаємо: `activate` виконано, а перезавантаження — окрема подія.
            timer.after(STUCK_MS).then(() => {
              if (!reloading) for (const notify of stuck) notify();
            });
          })
          .catch((error) => {
            activating = null;
            throw error;
          });
        activating = { promise, listen: wait.listen, stuck };
      }
      activating.listen(onWait);
      if (onStuck) activating.stuck.add(onStuck);
      return activating.promise;
    },

    /**
     * Нова версія вже керує сторінкою: перезавантажити, щойно в цій вкладці немає запису. Один раз на вкладку.
     * @param {Pick<UpdateCallbacks, 'onWait'>} [callbacks]
     * @returns {Promise<void>}
     */
    reload({ onWait } = {}) {
      if (!reloading) {
        const wait = waiting(async () => record.busy(), () => record.idle());
        reloading = { promise: wait.done.then(() => updater.reload()), listen: wait.listen };
      }
      reloading.listen(onWait);
      return reloading.promise;
    },
  };
}

/** @typedef {ReturnType<typeof createAppUpdate>} AppUpdateService */
