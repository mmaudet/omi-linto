import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';

import type { Database, SqlRow, SqlValue } from '@/engine';

/** The app's database file, in its own storage. */
const DATABASE_NAME = 'omi-linto.db';

/** The database port on the phone: SQLite through expo-sqlite. */
export function createExpoSqliteDatabase(): Database {
  let opened: Promise<SQLiteDatabase> | null = null;
  const database = () => (opened ??= open());
  return {
    async run(sql, params = []) {
      await (await database()).runAsync(sql, [...params]);
    },
    async all<Row extends SqlRow>(sql: string, params: readonly SqlValue[] = []) {
      return (await database()).getAllAsync<Row>(sql, [...params]);
    },
  };
}

async function open(): Promise<SQLiteDatabase> {
  const database = await openDatabaseAsync(DATABASE_NAME);
  // SQLite then syncs each transaction to the storage before it ends, as the port promises. It is SQLite's default,
  // but the Device frees what the phone has written on the strength of it.
  await database.execAsync('PRAGMA synchronous = FULL');
  return database;
}
