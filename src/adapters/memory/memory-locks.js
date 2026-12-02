// Позначки «запис живий» у пам'яті (порт LiveLocks, src/ports/recorder.js) — для тестів сервісів у Node.
// Як Web Locks: друга `hold` з тим самим ім'ям чекає, поки першу відпустять.
// `others` — імена, які нібито тримає інша вкладка (тест відновлення поруч із живим записом).

/** @param {{ others?: Iterable<string> }} [options] */
export function createMemoryLocks({ others = [] } = {}) {
  /** @type {Map<string, Promise<void>>} */
  const tails = new Map();
  const held = new Set(others);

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
        held.delete(name);
        release();
      };
    },
    isHeld: async (name) => held.has(name),
    /** Інша вкладка закрилася: її позначку відпущено. */
    release: (name) => void held.delete(name),
  };
  return locks;
}
