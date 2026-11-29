/** A value of a column or a parameter: bytes are a BLOB. */
export type SqlValue = string | number | null | Uint8Array;
export type SqlRow = Readonly<Record<string, SqlValue>>;

/**
 * The database port: SQLite, spoken in SQL. Each call runs one statement. A change is on the phone's storage once
 * its statement resolves: it survives the app's end and the phone's battery running out.
 */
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
  [
    // The Offline recordings that Retrieval received and that are not yet cut into Conversations, by window of records
    // of a ring, with the records' bytes. retrieved_at: when the Retrieval that received the window started.
    `CREATE TABLE retrieved_windows (
      ring TEXT NOT NULL,
      start_seq INTEGER NOT NULL,
      records INTEGER NOT NULL,
      retrieved_at INTEGER NOT NULL,
      bytes BLOB NOT NULL,
      PRIMARY KEY (ring, start_seq)
    )`,
  ],
  [
    // Whether each Conversation is a Call: 1 if it is, 0 if not.
    'ALTER TABLE conversations ADD COLUMN call INTEGER NOT NULL DEFAULT 0',
    // The phone calls that audio retrieved later may still fall in, by when each started and ended (null while it goes
    // on): their times only, never a number or a contact.
    'CREATE TABLE phone_calls (started_at INTEGER NOT NULL, ended_at INTEGER)',
  ],
  [
    // The frames that Capture received while the Audio timeline held, until it has caught up with them: numbered in the
    // order they came, with the number of the connection that brought them, and when each came, as it ended.
    `CREATE TABLE held_audio (
      id INTEGER PRIMARY KEY,
      connection INTEGER NOT NULL,
      arrived_at INTEGER NOT NULL,
      opus BLOB NOT NULL
    )`,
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
