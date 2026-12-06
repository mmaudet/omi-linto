import { createAudioFeed, type AudioFeed } from './audio-feed';
import type { CallDetection } from './call-detection';
import type { CallEvent } from './call-events';
import type { Capture } from './capture';
import type { Conversations } from './conversations';
import type { EnginePorts } from './engine';
import { reasonOf } from './errors';
import type { HeldAudio, HeldFrame } from './held-audio';
import { SAMPLE_RATE, type OpusDecoder } from './opus';
import { pauseBetween, type Pause } from './pause';
import { createQueue } from './queue';
import type { RetrievedAudio } from './retrieved-audio';
import type { TimelineTime } from './timeline-time';

/** Where audio that the timeline catches up with comes from: the Offline recordings, or a connection's frames held. */
type Source = 'retrieved' | number;

/**
 * The one Audio timeline (docs/adr/0005-one-audio-timeline.md): the Conversations are cut from Capture's audio and the
 * Retrieval's in the order the Device heard them. From the app's start, and from each disconnection, until the next
 * Retrieval settles, the timeline holds: the Conversation in progress stays open, and Capture's frames wait, as do the
 * phone calls' starts and ends, in the database. Then the timeline catches up with the Offline recordings and the
 * frames held, in the order of their times, and goes on with Capture. Offline recordings from before where the timeline
 * held, which a Retrieval that settled without them left on the Device, are cut into Conversations apart. The phone
 * stays awake while the timeline catches up.
 */
export function createAudioTimeline(
  { voiceActivity, clock, logger, keepAwake }: EnginePorts,
  {
    time,
    heldAudio,
    conversations,
    capture,
    openDecoder,
    retrievedAudio,
    callDetection,
    pause,
  }: {
    time: TimelineTime;
    heldAudio: HeldAudio;
    conversations: Conversations;
    capture: Pick<Capture, 'restartSpeech'>;
    openDecoder: () => OpusDecoder;
    retrievedAudio: Pick<RetrievedAudio, 'eachRecord' | 'cutApart' | 'forget'>;
    callDetection: Pick<CallDetection, 'boundaries' | 'forgetBefore'>;
    pause: Pick<Pause, 'periods' | 'forgetBefore'>;
  },
) {
  /** One catch-up at a time, and the phone calls' starts and ends in turn with them. */
  const enqueue = createQueue();
  /** The number of the last connection: the connections are numbered in the order they came, across the app's runs. */
  let lastConnection = 0;
  /** The number of the connection going on, if any. */
  let currentConnection: number | null = null;
  /** When the last call start or end that the Conversations learnt of happened: none reaches them twice. */
  let callsUntil = 0;
  /** The feed of the audio that the timeline catches up with, while it does. */
  let catchingUp: AudioFeed | null = null;

  async function callsAfter(since: number): Promise<CallEvent[]> {
    return (await callDetection.boundaries()).filter((boundary) => boundary.at > since);
  }

  /**
   * Catches up with the Offline recordings that the Retrieval which started at `retrievedAt` kept, if it caught up,
   * then with the frames held that the connection numbered `connection` and those before it brought, and goes on with
   * Capture if the Device is still connected.
   */
  async function catchUp(retrievedAt: number | null, connection: number) {
    const heldSince = time.now();
    let boundaries = await callsAfter(callsUntil);
    const feed = createAudioFeed(conversations, voiceActivity);
    catchingUp = feed;
    const decoder = openDecoder();
    let source: Source | null = null;
    let records = 0;
    let heldFrames = 0;
    let lastHeld = 0;
    let late = false;
    let failures = 0;

    /** Splits the audio at the calls' starts and ends up to `upTo`, as when the phone tells them. */
    async function splitAtCallsUntil(upTo: number) {
      for (let next = boundaries[0]; next && next.at <= upTo; next = boundaries[0]) {
        boundaries.shift();
        callsUntil = next.at;
        // The silences that have lasted by then close their Conversations first.
        time.advanceTo(next.at);
        feed.restartSpeech();
        await (next.inCall ? conversations.callStarted(next.at) : conversations.callEnded(next.at));
      }
    }

    /** The speech going on ends where the audio handed over stops. */
    async function endSpeech() {
      feed.restartSpeech();
      await conversations.audioEnded();
    }

    /** The audio handed over stopped where a Pause began: speech cut off ends there, and the audio after starts over. */
    async function stopForPause() {
      feed.stop();
      await conversations.audioEnded();
    }

    /**
     * Hands over frames from `from` that end together at `end`: a record's, or a frame held. `approximate` says that
     * `end` is an estimate.
     */
    async function handOver(from: Source, end: number, opus: readonly Uint8Array[], approximate = false) {
      const frames: { opus: Uint8Array; samples: Float32Array }[] = [];
      for (const one of opus) {
        try {
          frames.push({ opus: one, samples: await decoder.decode(one) });
        } catch (error) {
          // Frames that fail could fill the log: the first failure says why, the end how many there were.
          failures += 1;
          if (failures === 1) {
            logger.write({ level: 'warn', event: 'timeline.decodeFailed', details: { reason: reasonOf(error) } });
          }
        }
      }
      const samples = frames.reduce((count, frame) => count + frame.samples.length, 0);
      if (samples === 0) return;
      const start = end - (samples * 1000) / SAMPLE_RATE;
      // The Pauses as they stand now: the user may have Paused since the catch-up started.
      if (feed.dated && pauseBetween(pause.periods(), feed.endAfter(0), start)) await stopForPause();
      if (from === source) {
        feed.keepTime(end, samples);
      } else {
        // A connection's audio stops with it. The Offline recordings run on into the audio of the next connection.
        if (typeof source === 'number') await endSpeech();
        source = from;
        // Each source dates its audio its own way: the first frames from another are dated afresh, though no earlier
        // than where the audio handed over before them ends, which the Device's whole seconds may overlap.
        feed.dateNextSample(feed.dated ? Math.max(start, feed.endAfter(0)) : start);
      }
      for (const frame of frames) {
        await splitAtCallsUntil(feed.endAfter(0));
        time.advanceTo(feed.endAfter(frame.samples.length));
        await feed.take(frame.opus, frame.samples, approximate);
      }
    }

    async function handOverHeld(frame: HeldFrame) {
      await handOver(frame.connection, frame.arrivedAt, [frame.opus]);
      lastHeld = frame.id;
      heldFrames += 1;
    }

    // The frames that earlier connections brought, whose Retrievals did not settle: the records of the gaps between
    // them come in between, by their times.
    let held = heldAudio.take(connection - 1);
    const windows =
      retrievedAt === null
        ? []
        : await retrievedAudio.eachRecord(async (record) => {
            if (record.end <= heldSince) {
              late = true;
              return;
            }
            for (let frame = held[0]; frame && frame.arrivedAt <= record.end; frame = held[0]) {
              held.shift();
              await handOverHeld(frame);
            }
            records += 1;
            await handOver('retrieved', record.end, record.frames, record.approximate);
          });
    // Then those of this connection: the Device recorded what its Retrieval brought before they came.
    for (;;) {
      for (const frame of held) await handOverHeld(frame);
      held = heldAudio.take(connection);
      if (held.length > 0) continue;
      // The speech going on ends with the audio caught up with: Capture finds it again as it goes on.
      await endSpeech();
      // Disconnected, the timeline holds here until the next Retrieval settles.
      if (currentConnection !== connection) break;
      const until = clock.now();
      // The calls' starts and ends that the phone told meanwhile.
      boundaries = await callsAfter(callsUntil);
      await splitAtCallsUntil(until);
      held = heldAudio.take(connection);
      if (held.length > 0) continue;
      if (currentConnection !== connection) break;
      time.advanceTo(until);
      time.goOn();
      break;
    }
    catchingUp = null;
    if (late) await retrievedAudio.cutApart(windows, heldSince);
    await retrievedAudio.forget(windows);
    if (lastHeld > 0) await heldAudio.forget(lastHeld);
    // The Device has freed the audio recorded before: no audio retrieved later falls in calls or Pauses that ended before.
    if (retrievedAt !== null) {
      await callDetection.forgetBefore(retrievedAt);
      await pause.forgetBefore(retrievedAt);
    }
    logger.write({ level: 'info', event: 'timeline.caughtUp', details: { records, heldFrames, late, failures } });
  }

  return {
    /**
     * Loads the frames held when the app stopped. The timeline holds from where the last Conversation ended until the
     * first Retrieval settles: the Offline recordings from before are in Conversations, or are cut apart.
     */
    async load() {
      lastConnection = await heldAudio.load();
      time.advanceTo(conversations.lastEnd());
    },

    /** The Device connected. Returns the connection's number, which Capture keeps with the frames it holds. */
    connected(): number {
      lastConnection += 1;
      currentConnection = lastConnection;
      return currentConnection;
    },

    /** The Device disconnected: the timeline holds until the next Retrieval settles. */
    disconnected() {
      currentConnection = null;
      time.hold();
    },

    /**
     * The Retrieval of the connection going on settled: it caught up, as it started at `retrievedAt`, or it could not,
     * and the Offline recordings it kept wait for a later Retrieval. The timeline catches up with what it kept, then
     * with the frames held, and goes on with Capture.
     */
    retrievalSettled(retrievedAt: number | null): Promise<void> {
      const connection = currentConnection;
      if (connection === null) return Promise.resolve();
      return enqueue(async () => {
        // Asleep, the phone would catch up only as the Device's notifications wake it, as the Device sends more audio.
        const releaseAwake = keepAwake.acquire();
        try {
          await catchUp(retrievedAt, connection);
        } catch (error) {
          catchingUp = null;
          logger.write({ level: 'error', event: 'timeline.catchUpFailed', details: { reason: reasonOf(error) } });
          // The Conversations go on with Capture rather than hold for good.
          if (currentConnection === connection) time.goOn();
        } finally {
          releaseAwake();
        }
      });
    },

    /**
     * A phone call starts or ends. While the timeline goes on with Capture, the Conversations split there; while it
     * holds, the catch-up splits the audio there, as the phone calls' times are kept.
     */
    callBoundary(boundary: CallEvent) {
      enqueue(async () => {
        if (time.holding || boundary.at <= callsUntil) return;
        callsUntil = boundary.at;
        capture.restartSpeech();
        await (boundary.inCall ? conversations.callStarted(boundary.at) : conversations.callEnded(boundary.at));
      }).catch((error: unknown) => {
        logger.write({ level: 'error', event: 'timeline.callFailed', details: { reason: reasonOf(error) } });
      });
    },

    /** Forgets the speech going on in the audio caught up with: speech that goes on is found again. */
    restartSpeech() {
      catchingUp?.restartSpeech();
    },
  };
}
