import { createAudioFeed } from './audio-feed';
import type { CallDetection } from './call-detection';
import type { Clock } from './clock';
import { createConversations, type Conversations } from './conversations';
import type { EnginePorts } from './engine';
import { reasonOf } from './errors';
import { readStorageRecords, type StorageRecord } from './omi';
import type { OpusDecoder } from './opus';
import { createQueue } from './queue';
import type { Conversation } from './state';
import { createStore } from './store';
import type { Timers } from './timers';

/** A window of records that Retrieval received, kept in the database with its bytes until it is cut into Conversations. */
export interface RetrievedWindow {
  /**
   * The ring the records come from: its identifier, in hexadecimal; or, for a Device that names no ring, a name of the
   * Retrieval's own, which no later Retrieval takes for its ring.
   */
  readonly ring: string;
  /** The sequence number of its first record. */
  readonly start: number;
  readonly records: number;
  /** When the Retrieval that received it started, in milliseconds since the Unix epoch. */
  readonly retrievedAt: number;
}

// A type rather than an interface, so that it fits the database port's row type.
type WindowRow = { ring: string; start_seq: number; records: number; retrieved_at: number };

/** A time in whole seconds lies somewhere in its second: its middle errs least. */
const HALF_SECOND_MS = 500;

/** The newest record whose time the Device counted since it started, and when the Retrieval that received it began. */
interface NewestSinceStart {
  readonly writtenAt: number;
  readonly retrievedAt: number;
}

/**
 * The Offline recordings that Retrieval received: kept until the Retrieval has caught up, then cut into Conversations
 * at the times the Device recorded them, as Capture does with the audio it receives, and at the phone calls' starts and
 * ends. They are cut apart from Capture's audio, not yet on one Audio timeline with it
 * (docs/adr/0005-one-audio-timeline.md), so that their Conversations and Capture's can overlap.
 */
export function createRetrievedAudio(
  ports: EnginePorts,
  openDecoder: () => OpusDecoder,
  conversations: Conversations,
  silenceDuration: () => number,
  callDetection: Pick<CallDetection, 'boundaries' | 'forgetBefore'>,
) {
  const { database, voiceActivity, logger } = ports;
  /** One cut at a time: each cuts the windows kept by the time it starts. */
  const enqueue = createQueue();

  async function windowsKept(): Promise<RetrievedWindow[]> {
    const rows = await database.all<WindowRow>(
      'SELECT ring, start_seq, records, retrieved_at FROM retrieved_windows ORDER BY retrieved_at, start_seq',
    );
    return rows.map((row) => ({
      ring: row.ring,
      start: row.start_seq,
      records: row.records,
      retrievedAt: row.retrieved_at,
    }));
  }

  async function recordsOf(window: RetrievedWindow): Promise<StorageRecord[]> {
    const [row] = await database.all<{ bytes: Uint8Array }>(
      'SELECT bytes FROM retrieved_windows WHERE ring = ? AND start_seq = ?',
      [window.ring, window.start],
    );
    return readStorageRecords(row?.bytes ?? new Uint8Array(0));
  }

  /**
   * The Device counts time since it started while its clock is not set, until the app sets it. The newest record it
   * stamped so is dated as written when the phone came back for it, which the Device's silences make late.
   */
  async function newestSinceStart(windows: readonly RetrievedWindow[]): Promise<NewestSinceStart | null> {
    for (const window of [...windows].reverse()) {
      for (const record of (await recordsOf(window)).reverse()) {
        if (record.sinceStart) return { writtenAt: record.writtenAt, retrievedAt: window.retrievedAt };
      }
    }
    return null;
  }

  /** About when the record's last frame ended, in milliseconds since the Unix epoch: the Device wrote it then. */
  function endOf(record: StorageRecord, newest: NewestSinceStart | null): number {
    if (!record.sinceStart || !newest) return record.writtenAt + HALF_SECOND_MS;
    return newest.retrievedAt - (newest.writtenAt - record.writtenAt);
  }

  /**
   * Cuts the windows kept into Conversations, then forgets them. The audio ends where the Retrieval that caught up
   * started, `retrievedAt`: the Device had come back then.
   */
  async function cut(retrievedAt: number) {
    const windows = await windowsKept();
    if (windows.length === 0) return;
    // The Conversations of audio that happened earlier: they wait for silences by the audio's time.
    const time = createAudioTime();
    const cutOut = createStore<readonly Conversation[]>([]);
    const cutter = createConversations({ ...ports, clock: time, timers: time }, cutOut, silenceDuration);
    const feed = createAudioFeed(cutter, voiceActivity);
    const decoder = openDecoder();
    const newest = await newestSinceStart(windows);
    const boundaries = await callDetection.boundaries();

    /** Splits the audio at the calls' starts and ends up to `until`, as Capture does when the phone tells them. */
    async function splitAtCallsUntil(until: number) {
      for (let next = boundaries[0]; next && next.at <= until; next = boundaries[0]) {
        boundaries.shift();
        // The silences that have lasted by then close their Conversations first.
        time.advanceTo(next.at);
        feed.restartSpeech();
        await (next.inCall ? cutter.callStarted(next.at) : cutter.callEnded(next.at));
      }
    }

    let failures = 0;
    for (const window of windows) {
      for (const record of await recordsOf(window)) {
        const frames: { opus: Uint8Array; samples: Float32Array }[] = [];
        for (const opus of record.frames) {
          try {
            frames.push({ opus, samples: await decoder.decode(opus) });
          } catch (error) {
            // Frames that fail could fill the log: the first failure says why, the end of the cut how many there were.
            failures += 1;
            if (failures === 1) {
              logger.write({ level: 'warn', event: 'retrieval.decodeFailed', details: { reason: reasonOf(error) } });
            }
          }
        }
        const samples = frames.reduce((count, frame) => count + frame.samples.length, 0);
        if (samples === 0) continue;
        feed.keepTime(endOf(record, newest), samples);
        for (const frame of frames) {
          await splitAtCallsUntil(feed.endAfter(0));
          time.advanceTo(feed.endAfter(frame.samples.length));
          await feed.take(frame.opus, frame.samples);
        }
      }
    }
    // The audio ends: speech cut off ends there. A call that goes on is Capture's from there on, and the last
    // Conversation closes once its silence has lasted.
    await cutter.captureEnded();
    await splitAtCallsUntil(retrievedAt);
    await cutter.callEnded(Math.max(retrievedAt, time.now()));
    time.advanceTo(time.now() + silenceDuration());
    await cutter.settled();
    // Should the app end before the windows are forgotten, the next cut would add their Conversations a second time.
    await conversations.addClosed(cutOut.get());
    for (const window of windows) {
      await database.run('DELETE FROM retrieved_windows WHERE ring = ? AND start_seq = ?', [window.ring, window.start]);
    }
    logger.write({
      level: 'info',
      event: 'retrieval.cut',
      details: { windows: windows.length, conversations: cutOut.get().length, failures },
    });
  }

  return {
    /** Where the records kept of the ring `ring` end, as a sequence number, or null if none are kept. */
    async frontier(ring: string): Promise<number | null> {
      const [row] = await database.all<{ frontier: number | null }>(
        'SELECT MAX(start_seq + records) AS frontier FROM retrieved_windows WHERE ring = ?',
        [ring],
      );
      return row?.frontier ?? null;
    },

    /** Keeps a window of records on the phone's storage, before the Device is told it may free them. */
    async keep(window: RetrievedWindow, bytes: Uint8Array): Promise<void> {
      await database.run(
        'INSERT OR REPLACE INTO retrieved_windows (ring, start_seq, records, retrieved_at, bytes) VALUES (?, ?, ?, ?, ?)',
        [window.ring, window.start, window.records, window.retrievedAt, bytes],
      );
    },

    /**
     * Cuts the windows kept into Conversations, once the Retrieval that started at `retrievedAt` has caught up: the
     * Device has then freed every window kept, so that none is needed any more to tell it where the phone stands. The
     * calls that ended before then are forgotten: no audio retrieved later falls in them.
     */
    cutConversations(retrievedAt: number): Promise<void> {
      return enqueue(async () => {
        try {
          await cut(retrievedAt);
          await callDetection.forgetBefore(retrievedAt);
        } catch (error) {
          logger.write({ level: 'error', event: 'retrieval.cutFailed', details: { reason: reasonOf(error) } });
        }
      });
    },
  };
}

export type RetrievedAudio = ReturnType<typeof createRetrievedAudio>;

/**
 * The time of audio recorded earlier, as a clock and timers that move on only as the audio is played through: due
 * callbacks run in the order of their times.
 */
function createAudioTime(): Clock & Timers & { advanceTo(time: number): void } {
  let now = 0;
  let waiting: { readonly at: number; readonly callback: () => void }[] = [];
  return {
    now: () => now,
    after(ms, callback) {
      const timer = { at: now + ms, callback };
      waiting.push(timer);
      return () => {
        waiting = waiting.filter((other) => other !== timer);
      };
    },
    advanceTo(time) {
      for (;;) {
        let next = waiting[0];
        for (const timer of waiting) if (next && timer.at < next.at) next = timer;
        if (!next || next.at > time) break;
        const due = next;
        waiting = waiting.filter((other) => other !== due);
        now = Math.max(now, due.at);
        due.callback();
      }
      now = Math.max(now, time);
    },
  };
}
