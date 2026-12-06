import type { AppExit } from './app-exits';
import type { EnginePorts } from './engine';

/** Android's names for why a process ended, by their codes: the REASON_ constants of ApplicationExitInfo. */
const REASON_NAMES = [
  'UNKNOWN',
  'EXIT_SELF',
  'SIGNALED',
  'LOW_MEMORY',
  'CRASH',
  'CRASH_NATIVE',
  'ANR',
  'INITIALIZATION_FAILURE',
  'PERMISSION_CHANGE',
  'EXCESSIVE_RESOURCE_USAGE',
  'USER_REQUESTED',
  'USER_STOPPED',
  'DEPENDENCY_DIED',
  'OTHER',
  'FREEZER',
  'PACKAGE_STATE_CHANGE',
  'PACKAGE_UPDATED',
];

function logExit({ logger }: Pick<EnginePorts, 'logger'>, exit: AppExit) {
  logger.write({
    level: 'info',
    event: 'app.exited',
    details: {
      exitedAt: new Date(exit.at).toISOString(),
      // A code that a later Android version adds keeps its number.
      reason: REASON_NAMES[exit.reason] ?? String(exit.reason),
      status: exit.status,
      importance: exit.importance,
      pssKb: exit.pssKb,
      rssKb: exit.rssKb,
      description: exit.description,
    },
  });
}

/** When the last end of the app's process that the log holds happened is kept as JSON under this key of settings. */
const LOGGED_UNTIL_KEY = 'exitsLoggedUntil';

/**
 * Writes to the log the ends of the app's process that Android recorded since those it wrote, the oldest first. It
 * keeps when the last of them happened before writing them: should the phone fail to keep it, they wait for the next
 * start rather than appear twice. An exit that Android dates at or before the last one written is left out: one in the
 * same millisecond, which the app's single process cannot have, or one before the phone's clock was set back past it.
 */
export async function logAppExits(ports: Pick<EnginePorts, 'appExits' | 'database' | 'logger'>): Promise<void> {
  const { appExits, database } = ports;
  const [row] = await database.all<{ value: string }>('SELECT value FROM settings WHERE key = ?', [LOGGED_UNTIL_KEY]);
  const loggedUntil = row ? (JSON.parse(row.value) as number) : -Infinity;
  const exits = (await appExits.recorded()).filter((exit) => exit.at > loggedUntil).sort((a, b) => a.at - b.at);
  const last = exits.at(-1);
  if (!last) return;
  await database.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [
    LOGGED_UNTIL_KEY,
    JSON.stringify(last.at),
  ]);
  for (const exit of exits) logExit(ports, exit);
}
