// Позначки «запис живий» у пам'яті (порт LiveLocks, src/ports/recorder.js) — для тестів сервісів у Node.
// Як Web Locks: друга `hold` з тим самим ім'ям чекає, поки першу відпустять.
// `others` — імена, які нібито тримає інша вкладка (тест відновлення поруч із живим записом).

/** @param {{ others?: Iterable<string> }} [options] */
export function createMemoryLocks({ others = [] } = {}) {
  /** @type {Map<string, Promise<void>>} */
  const tails = new Map();
  const held = new Set(others);
  /** @type {Map<string, (() => void)[]>} */
  const waiters = new Map();
  /** @param {string} name */
  const drop = (name) => {
    held.delete(name);
    for (const wake of waiters.get(name) ?? []) wake();
    waiters.delete(name);
  };

  /** @type {import('../../ports/recorder.js').LiveLocks & { release(name: string): void }} */
  const locks = {
    async hold(name) {
      const previous = tails.get(name) ?? Promise.resolve();
      /** @type {() => void} */
      let release = () => {};
      const done = new Promise((resolve) => (release = () => resolve(undefined)));
      tails.set(name, previous.then(() => done));
      await previous;
      held.add(name);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        drop(name);
        release();
      };
    },
    isHeld: async (name) => held.has(name),
    heldWithPrefix: async (prefix) => [...held].filter((name) => name.startsWith(prefix)),
    released: (name) =>
      held.has(name) ? new Promise((resolve) => waiters.set(name, [...(waiters.get(name) ?? []), () => resolve(undefined)])) : Promise.resolve(),
    /** Інша вкладка закрилася чи закінчила запис: її позначку відпущено. */
    release: (name) => drop(name),
  };
  return locks;
}
