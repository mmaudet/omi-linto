import type { DatabaseSync } from 'node:sqlite';

import type { Database, SqlRow, SqlValue } from '../../src/engine';

/** The database port on Node: SQLite through node:sqlite, the same SQL the phone runs through expo-sqlite. */
export function createNodeSqliteDatabase(sqlite: DatabaseSync): Database {
  return {
    async run(sql, params = []) {
      sqlite.prepare(sql).run(...params);
    },
    async all<Row extends SqlRow>(sql: string, params: readonly SqlValue[] = []) {
      return sqlite.prepare(sql).all(...params) as Row[];
    },
  };
}
