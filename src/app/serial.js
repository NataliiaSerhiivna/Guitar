// Черга промісів (CLAUDE.md, правило 11): кожна задача починається лише після попередньої.
// Помилка однієї задачі не зупиняє чергу: її отримує лише той, хто цю задачу поставив.

/**
 * @returns {<T>(task: () => Promise<T> | T) => Promise<T>}
 */
export function createSerial() {
  /** @type {Promise<unknown>} */
  let queue = Promise.resolve();
  return (task) => {
    const run = queue.then(task);
    queue = run.catch(() => {});
    return run;
  };
}
