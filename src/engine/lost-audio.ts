import type { EnginePorts } from './engine';
import { reasonOf } from './errors';
import { RECORD_AUDIO_MS } from './omi';
import { createQueue } from './queue';
import type { LostAudio } from './state';
import type { Store } from './store';

/** Where the phone keeps, in the settings table, the count of records it last learnt of, and the last loss. */
const DROPPED_KEY = 'droppedRecords';
const LOST_KEY = 'lostAudio';

/** The records the Device said it overwrote in a ring: null for a Device that names none. */
interface DroppedRecords {
  readonly ring: string | null;
  readonly count: number;
}

function isDroppedRecords(value: unknown): value is DroppedRecords {
  if (typeof value !== 'object' || value === null) return false;
  const { ring, count } = value as Record<string, unknown>;
  return (ring === null || typeof ring === 'string') && typeof count === 'number';
}

function isLostAudio(value: unknown): value is LostAudio {
  if (typeof value !== 'object' || value === null) return false;
  const { durationMs, learntAt } = value as Record<string, unknown>;
  return typeof durationMs === 'number' && typeof learntAt === 'number';
}

/**
 * Lost audio: once its storage is full, the Device overwrites its oldest records, unsent. It counts them in each
 * ring, from when the ring was erased, and says how many in each answer to INFO. The phone turns what is new since it
 * last learnt the count into a duration, which it keeps for the UI, and tells the user in a notification once the
 * Retrieval that revealed it has ended, with all it revealed. The first count the phone learns is new in whole: the
 * Device may have overwritten them long before. Should the app end before the Retrieval does, the user learns of the
 * loss from the Device tab alone.
 */
export function createLostAudio({ database, notifications, clock, logger }: EnginePorts, store: Store<LostAudio | null>) {
  /** One count at a time: each counts from the one before. */
  const enqueue = createQueue();
  let lastCount: DroppedRecords | null = null;
  /** When the Retrieval that revealed the last loss started, until it ends and tells the user. */
  let revealedBy: number | null = null;

  async function save(key: string, value: DroppedRecords | LostAudio) {
    await database.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [key, JSON.stringify(value)]);
  }

  return {
    /** Loads the count and the loss the phone last learnt of. */
    async load() {
      const rows = await database.all<{ key: string; value: string }>(
        'SELECT key, value FROM settings WHERE key IN (?, ?)',
        [DROPPED_KEY, LOST_KEY],
      );
      for (const row of rows) {
        const value = JSON.parse(row.value) as unknown;
        if (row.key === DROPPED_KEY && isDroppedRecords(value)) lastCount = value;
        if (row.key === LOST_KEY && isLostAudio(value)) store.update(() => value);
      }
    },

    /**
     * The Retrieval that started at `retrievedAt` learnt that the Device overwrote `count` records in the ring `ring`.
     * What it learns adds to the loss it revealed before.
     */
    revealed(ring: string | null, count: number, retrievedAt: number): Promise<void> {
      return enqueue(async () => {
        const previous = lastCount;
        const sameRing = previous !== null && previous.ring === ring && count >= previous.count;
        const records = sameRing ? count - previous.count : count;
        if (sameRing && records === 0) return;
        lastCount = { ring, count };
        await save(DROPPED_KEY, lastCount);
        if (records === 0) return;
        const revealedBefore = revealedBy === retrievedAt ? (store.get()?.durationMs ?? 0) : 0;
        const lost: LostAudio = { durationMs: records * RECORD_AUDIO_MS + revealedBefore, learntAt: clock.now() };
        await save(LOST_KEY, lost);
        store.update(() => lost);
        revealedBy = retrievedAt;
        logger.write({ level: 'warn', event: 'retrieval.audioLost', details: { records } });
      });
    },

    /** The Retrieval that started at `retrievedAt` has ended: the user learns of the loss it revealed, if any. */
    retrievalEnded(retrievedAt: number): Promise<void> {
      return enqueue(async () => {
        const lost = store.get();
        if (revealedBy !== retrievedAt || !lost) return;
        revealedBy = null;
        await notifications.show({ kind: 'audioLost', durationMs: lost.durationMs }).catch((error: unknown) => {
          logger.write({ level: 'warn', event: 'notifications.showFailed', details: { reason: reasonOf(error) } });
        });
      });
    },
  };
}

export type LostAudioCounter = ReturnType<typeof createLostAudio>;
