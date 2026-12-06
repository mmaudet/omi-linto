import { DatabaseSync } from 'node:sqlite';

import type { Database, SqlRow, SqlValue } from '../../src/engine';

/**
 * The database port on Node: SQLite through node:sqlite, the same SQL the phone runs through expo-sqlite. Each test
 * has a database of its own, in memory.
 */
export class NodeSqliteDatabase implements Database {
  private readonly sqlite = new DatabaseSync(':memory:');
  private dying = false;

  async run(sql: string, params: readonly SqlValue[] = []) {
    await this.surviveWrite();
    this.sqlite.prepare(sql).run(...params);
  }

  async all<Row extends SqlRow>(sql: string, params: readonly SqlValue[] = []) {
    return this.sqlite.prepare(sql).all(...params) as Row[];
  }

  /** The phone's storage fills up: from now on, every write fails. */
  fillUp() {
    this.sqlite.exec('PRAGMA query_only = ON');
  }

  /** The user frees some of the phone's storage: writes succeed again. */
  makeRoom() {
    this.sqlite.exec('PRAGMA query_only = OFF');
  }

  /**
   * The app's process dies during its next write, as when the battery runs out: the statement never ends and changes
   * nothing. The test then starts the app again (see `restart`).
   */
  dieDuringNextWrite() {
    this.dying = true;
  }

  /** Never returns from the write that the process dies in. */
  private async surviveWrite() {
    if (!this.dying) return;
    this.dying = false;
    await new Promise<never>(() => undefined);
  }
}
