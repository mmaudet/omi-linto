import { createAudioFeed } from './audio-feed';
import type { CallDetection } from './call-detection';
import { createConversations, type Conversations } from './conversations';
import { datesOf, type DeviceClock, type RecordDate, type Stamp } from './device-clock';
import type { EnginePorts } from './engine';
import { reasonOf } from './errors';
import { FRAME_MS, readStorageRecords, type StorageRecord } from './omi';
import { SAMPLE_RATE, type OpusDecoder } from './opus';
import { inPause, pauseBetween, type Pause } from './pause';
import type { Conversation } from './state';
import { createStore } from './store';
import { createTimelineTime } from './timeline-time';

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
  /** The Device's clock as the phone found it and set it at that Retrieval's connection. */
  readonly clock: DeviceClock;
}

// A type rather than an interface, so that it fits the database port's row type.
type WindowRow = {
  ring: string;
  start_seq: number;
  records: number;
  retrieved_at: number;
  clock_behind: number | null;
  clock_set_from: number | null;
  clock_previous_set: number | null;
};

/**
 * A record of the Offline recordings, with about when its last frame ended, in milliseconds since the Unix epoch, and
 * whether that is an estimate: the Device's clock was not set, or wrong in a way the phone could not correct.
 */
export interface DatedRecord extends RecordDate {
  readonly frames: readonly Uint8Array[];
}

/** From when to when a record's audio may lie, in milliseconds since the Unix epoch. */
interface Span {
  readonly from: number;
  readonly to: number;
}

/**
 * Where the audio of each record of `stamps`, dated by `dates`, may lie: where the phone dated it, if the date is not an
 * estimate; else anywhere after the audio of the records before it with dates that are not, before the audio of those
 * after it, and before the Retrieval that brought it. The Device records in order, but an estimate may be off by a lot.
 */
function spansOf(stamps: readonly Stamp[], dates: readonly RecordDate[]): Span[] {
  const sure = (index: number) => {
    const date = dates[index];
    return date && !date.approximate ? date : null;
  };
  const froms: number[] = [];
  let after = -Infinity;
  for (const [index, stamp] of stamps.entries()) {
    const date = sure(index);
    froms[index] = date ? date.end - stamp.durationMs : after;
    if (date) after = date.end;
  }
  const spans: Span[] = [];
  let before = Infinity;
  for (let index = stamps.length - 1; index >= 0; index--) {
    const stamp = stamps[index];
    if (!stamp) continue;
    const date = sure(index);
    const from = froms[index] ?? -Infinity;
    spans[index] = { from, to: date ? date.end : Math.min(before, stamp.retrievedAt) };
    if (date) before = from;
  }
  return spans;
}

/**
 * The Offline recordings that Retrieval received: kept until the Retrieval has caught up, then handed to the Audio
 * timeline in the order the Device recorded them (docs/adr/0005-one-audio-timeline.md). Those the timeline has passed
 * already, as when a Retrieval settled without them, are cut into Conversations apart, at the times the Device recorded
 * them, as Capture does with the audio it receives, and at the phone calls' starts and ends. Each window keeps the
 * Device's clock as its Retrieval found it, which dates its records (device-clock.ts).
 */
export function createRetrievedAudio(
  ports: EnginePorts,
  openDecoder: () => OpusDecoder,
  conversations: Conversations,
  silenceDuration: () => number,
  callDetection: Pick<CallDetection, 'boundaries'>,
  pause: Pick<Pause, 'periods'>,
) {
  const { database, voiceActivity, logger } = ports;

  async function windowsKept(): Promise<RetrievedWindow[]> {
    const rows = await database.all<WindowRow>(
      `SELECT ring, start_seq, records, retrieved_at, clock_behind, clock_set_from, clock_previous_set
       FROM retrieved_windows ORDER BY retrieved_at, start_seq`,
    );
    return rows.map((row) => ({
      ring: row.ring,
      start: row.start_seq,
      records: row.records,
      retrievedAt: row.retrieved_at,
      clock: { behindMs: row.clock_behind, setFrom: row.clock_set_from, previousSetAt: row.clock_previous_set },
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
   * Hands the records of `windows` to `take` in order, each with about when its last frame ended: the Device wrote it
   * then. The dates take every record's time first, a window at a time. Nothing the Device recorded during a Pause is
   * kept, nor what it may have, by a date the phone estimated.
   */
  async function eachDated(
    windows: readonly RetrievedWindow[],
    take: (record: DatedRecord) => Promise<void>,
  ): Promise<void> {
    const stamps: Stamp[] = [];
    for (const window of windows) {
      (await recordsOf(window)).forEach((record, index) => {
        stamps.push({
          clock: window.clock,
          retrievedAt: window.retrievedAt,
          seq: window.start + index,
          writtenAt: record.writtenAt,
          sinceStart: record.sinceStart,
          durationMs: record.frames.length * FRAME_MS,
        });
      });
    }
    const dates = datesOf(stamps);
    const spans = spansOf(stamps, dates);
    // Only a Pause during which the Device was away may have left audio in its Offline recordings.
    const pausesAway = (await pause.periods()).filter((period) => period.away);
    let index = 0;
    for (const window of windows) {
      for (const record of await recordsOf(window)) {
        const date = dates[index];
        const span = spans[index];
        index += 1;
        if (!date || !span || inPause(pausesAway, span.from, span.to)) continue;
        await take({ ...date, frames: record.frames });
      }
    }
  }

  /**
   * Cuts the records of `windows` that end by `until` into Conversations of their own, which join the list at their
   * times. Their audio ends there at the latest: the Audio timeline held from then on.
   */
  async function cutApart(windows: readonly RetrievedWindow[], until: number) {
    // The Conversations of audio that happened earlier: they wait for silences by the audio's time, which never goes on
    // with the clock.
    const time = createTimelineTime(ports);
    const cutOut = createStore<readonly Conversation[]>([]);
    const cutter = createConversations({ ...ports, clock: time, timers: time }, cutOut, silenceDuration);
    const feed = createAudioFeed(cutter, voiceActivity);
    const decoder = openDecoder();
    const boundaries = await callDetection.boundaries();
    const pauses = await pause.periods();

    /** Splits the audio at the calls' starts and ends up to `upTo`, as Capture does when the phone tells them. */
    async function splitAtCallsUntil(upTo: number) {
      for (let next = boundaries[0]; next && next.at <= upTo; next = boundaries[0]) {
        boundaries.shift();
        // The silences that have lasted by then close their Conversations first.
        time.advanceTo(next.at);
        feed.restartSpeech();
        await (next.inCall ? cutter.callStarted(next.at) : cutter.callEnded(next.at));
      }
    }

    let failures = 0;
    await eachDated(windows, async (record) => {
      if (record.end > until) return;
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
      if (samples === 0) return;
      // The audio stopped where a Pause began: speech cut off ends there, and the audio after starts over.
      if (feed.dated && pauseBetween(pauses, feed.endAfter(0), record.end - (samples * 1000) / SAMPLE_RATE)) {
        feed.stop();
        await cutter.audioEnded();
      }
      feed.keepTime(record.end, samples);
      for (const frame of frames) {
        await splitAtCallsUntil(feed.endAfter(0));
        time.advanceTo(feed.endAfter(frame.samples.length));
        await feed.take(frame.opus, frame.samples, record.approximate);
      }
    });
    // The audio ends: speech cut off ends there. A call that goes on is Capture's from there on, and the last
    // Conversation closes once its silence has lasted.
    await cutter.audioEnded();
    await splitAtCallsUntil(until);
    await cutter.callEnded(Math.max(until, time.now()));
    time.advanceTo(time.now() + silenceDuration());
    await cutter.settled();
    await conversations.addClosed(cutOut.get());
    logger.write({
      level: 'info',
      event: 'retrieval.cut',
      details: { windows: windows.length, conversations: cutOut.get().length, failures },
    });
  }

  return {
    /**
     * Hands the records kept to `take`, one after the other in the order the Device recorded them, dated. Returns the
     * windows they came in, to forget once their audio is in Conversations.
     */
    async eachRecord(take: (record: DatedRecord) => Promise<void>): Promise<RetrievedWindow[]> {
      const windows = await windowsKept();
      await eachDated(windows, take);
      return windows;
    },

    cutApart,

    /**
     * Forgets windows whose audio is in Conversations. Should the app end before, the next Retrieval that catches up
     * would add it a second time.
     */
    async forget(windows: readonly RetrievedWindow[]): Promise<void> {
      for (const { ring, start } of windows) {
        await database.run('DELETE FROM retrieved_windows WHERE ring = ? AND start_seq = ?', [ring, start]);
      }
    },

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
        `INSERT OR REPLACE INTO retrieved_windows
           (ring, start_seq, records, retrieved_at, clock_behind, clock_set_from, clock_previous_set, bytes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          window.ring,
          window.start,
          window.records,
          window.retrievedAt,
          window.clock.behindMs,
          window.clock.setFrom,
          window.clock.previousSetAt,
          bytes,
        ],
      );
    },
  };
}

export type RetrievedAudio = ReturnType<typeof createRetrievedAudio>;
