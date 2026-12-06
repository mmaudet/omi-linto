import type { AppExit, AppExits } from '../../src/engine';

/** The ends of the app's process that Android keeps a record of, across the app's restarts. */
export class FakeAppExits implements AppExits {
  private exits: AppExit[] = [];
  private readWillFail = false;

  async recorded(): Promise<readonly AppExit[]> {
    if (this.readWillFail) {
      this.readWillFail = false;
      throw new Error('The activity manager could not be reached');
    }
    // Android gives the most recent first.
    return [...this.exits].sort((a, b) => b.at - a.at);
  }

  /** Android records that the app's process ended. */
  record(exit: AppExit): void {
    this.exits.push(exit);
  }

  /** The next read fails. */
  failNextRead(): void {
    this.readWillFail = true;
  }
}
