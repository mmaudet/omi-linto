import type { EnginePorts } from './engine';
import { reasonOf } from './errors';

/** A frame that Capture received while the Audio timeline held. */
export interface HeldFrame {
  /** The frames held are numbered in the order they came, across the app's runs. */
  readonly id: number;
  /**
   * The number of the connection that brought it: the Audio timeline numbers the connections in the order they came,
   * across the app's runs.
   */
  readonly connection: number;
  /** When the notification that completed it came, as it ended, in milliseconds since the Unix epoch. */
  readonly arrivedAt: number;
  readonly opus: Uint8Array;
}

// A type rather than an interface, so that it fits the database port's row type.
type HeldFrameRow = { id: number; connection: number; arrived_at: number; opus: Uint8Array };

/** How many frames one statement keeps at most: four parameters each, far below SQLite's limit. */
const FRAMES_PER_STATEMENT = 250;

/**
 * The frames that Capture received while the Audio timeline held, kept on the phone's storage, so that they survive the
 * app's end, until the timeline has caught up with them.
 */
export function createHeldAudio({ database, logger }: Pick<EnginePorts, 'database' | 'logger'>) {
  /** The frames held that the timeline has not taken yet, in the order they came. */
  let held: HeldFrame[] = [];
  /** The frames held that are not on the phone's storage yet. */
  const unsaved: HeldFrame[] = [];
  let saving: Promise<void> | null = null;
  let nextId = 1;

  /** Keeps the frames not saved yet, those that come meanwhile included, a statement for many. */
  async function saveAll() {
    while (unsaved.length > 0) {
      const frames = unsaved.splice(0, FRAMES_PER_STATEMENT);
      await database.run(
        `INSERT INTO held_audio (id, connection, arrived_at, opus) VALUES ${frames.map(() => '(?, ?, ?, ?)').join(', ')}`,
        frames.flatMap((frame) => [frame.id, frame.connection, frame.arrivedAt, frame.opus]),
      );
    }
  }

  function save() {
    if (saving) return;
    saving = saveAll()
      .catch((error: unknown) => {
        // The frames stay held until the app stops.
        logger.write({ level: 'error', event: 'capture.holdFailed', details: { reason: reasonOf(error) } });
      })
      .finally(() => {
        saving = null;
        // Frames that came as the last statement ended.
        if (unsaved.length > 0) save();
      });
  }

  return {
    /** Loads the frames held when the app stopped. Returns the number of the last connection they came with, or 0. */
    async load(): Promise<number> {
      const rows = await database.all<HeldFrameRow>(
        'SELECT id, connection, arrived_at, opus FROM held_audio ORDER BY id',
      );
      held = rows.map((row) => ({ id: row.id, connection: row.connection, arrivedAt: row.arrived_at, opus: row.opus }));
      nextId = (rows.at(-1)?.id ?? 0) + 1;
      return rows.reduce((last, row) => Math.max(last, row.connection), 0);
    },

    /** Holds a frame that the connection numbered `connection` brought, and keeps it on the phone's storage. */
    add(connection: number, arrivedAt: number, opus: Uint8Array) {
      const frame = { id: nextId++, connection, arrivedAt, opus };
      held.push(frame);
      unsaved.push(frame);
      save();
    },

    /** Takes the frames held so far that the connection numbered `connection` and those before brought, in order. */
    take(connection: number): HeldFrame[] {
      const taken = held.filter((frame) => frame.connection <= connection);
      held = held.filter((frame) => frame.connection > connection);
      return taken;
    },

    /** Forgets the frames up to `lastId`, once the timeline has caught up with them. */
    async forget(lastId: number) {
      while (saving) await saving;
      await database.run('DELETE FROM held_audio WHERE id <= ?', [lastId]);
    },
  };
}

export type HeldAudio = ReturnType<typeof createHeldAudio>;
