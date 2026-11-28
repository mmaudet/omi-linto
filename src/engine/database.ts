export type SqlValue = string | number | null;
export type SqlRow = Readonly<Record<string, SqlValue>>;

/** The database port: SQLite, spoken in SQL. Each call runs one statement. */
export interface Database {
  run(sql: string, params?: readonly SqlValue[]): Promise<void>;
  all<Row extends SqlRow>(sql: string, params?: readonly SqlValue[]): Promise<Row[]>;
}

/**
 * The schema, one migration per app version that changed it. A migration is never edited once released: the next
 * change adds a migration. SQLite's user_version counts the migrations a database has run.
 */
const MIGRATIONS: readonly (readonly string[])[] = [
  [
    `CREATE TABLE conversations (
      id INTEGER PRIMARY KEY,
      started_at INTEGER NOT NULL,
      ended_at INTEGER,
      state TEXT NOT NULL
    )`,
    'CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  ],
  [
    // Each Conversation's audio file, by its name in the app's files: null while it is in progress, or if it has none.
    'ALTER TABLE conversations ADD COLUMN audio TEXT',
  ],
];

/** Brings the database to the current schema, each migration in a transaction of its own. */
export async function migrate(database: Database): Promise<void> {
  const [row] = await database.all<{ user_version: number }>('PRAGMA user_version');
  for (let version = row?.user_version ?? 0; version < MIGRATIONS.length; version++) {
    await database.run('BEGIN');
    try {
      for (const statement of MIGRATIONS[version] ?? []) await database.run(statement);
      await database.run(`PRAGMA user_version = ${version + 1}`);
      await database.run('COMMIT');
    } catch (error) {
      await database.run('ROLLBACK');
      throw error;
    }
  }
}
