/** Counts the test adapters' unfinished operations, so that the harness can wait until the engine has caught up. */
export class PendingWork {
  private count = 0;

  get idle(): boolean {
    return this.count === 0;
  }

  track<T>(operation: Promise<T>): Promise<T> {
    this.count++;
    return operation.finally(() => {
      this.count--;
    });
  }
}
