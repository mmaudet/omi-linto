import { Directory, File, Paths } from 'expo-file-system';

import type { Logger } from '@/engine';

const CURRENT = 'app.log';
const PREVIOUS = 'app.1.log';
/** Two files of this size at most: the current one and the one before. */
const MAX_FILE_BYTES = 512 * 1024;

/**
 * Keeps the app's logs on the phone as JSON lines, with the time of each entry. The user exports them by hand.
 * Logging never fails the app: an entry that cannot be written is lost.
 */
export function createFileLogger(): Logger {
  const directory = new Directory(Paths.document, 'logs');
  let ready = false;

  return {
    write(entry) {
      const line = JSON.stringify({ at: new Date().toISOString(), ...entry });
      if (__DEV__) console.log(line);
      try {
        if (!ready) {
          directory.create({ intermediates: true, idempotent: true });
          ready = true;
        }
        const current = new File(directory, CURRENT);
        if (current.exists && current.size > MAX_FILE_BYTES) {
          current.moveSync(new File(directory, PREVIOUS), { overwrite: true });
        }
        const file = new File(directory, CURRENT);
        if (!file.exists) file.create();
        file.writeSync(`${line}\n`, { append: true });
      } catch {
        // Best effort, by design: see above.
      }
    },
  };
}
