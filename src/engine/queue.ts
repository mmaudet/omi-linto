/**
 * Runs tasks one after the other, in the order they come, each once the previous one has settled. A task that fails
 * rejects its own promise and does not stop the ones after it.
 */
export function createQueue() {
  let last: Promise<unknown> = Promise.resolve();
  return function enqueue<T>(task: () => T | Promise<T>): Promise<T> {
    const result = last.then(task);
    last = result.catch(() => undefined);
    return result;
  };
}
