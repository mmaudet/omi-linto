import { createAudioFeed, type AudioFeed } from './audio-feed';
import type { Conversations } from './conversations';
import type { LinkConnection, Unsubscribe } from './device-link';
import type { EnginePorts } from './engine';
import { reasonOf } from './errors';
import type { HeldAudio } from './held-audio';
import { AUDIO_DATA, OMI_SERVICE, createFrameAssembler } from './omi';
import type { OpusDecoder } from './opus';
import type { Pause } from './pause';
import { createQueue } from './queue';
import type { TimelineTime } from './timeline-time';

/**
 * Capture: receives the connected Device's audio, decodes it with a decoder of its own for each connection, and hands
 * it to the Conversations, dated by the phone's clock as it comes. While the Audio timeline holds, until the audio from
 * before has come back, it holds the frames instead, for the timeline to catch up with. The phone stays awake while
 * audio waits for Capture.
 */
export function createCapture(
  { voiceActivity, clock, logger, keepAwake }: EnginePorts,
  openDecoder: () => OpusDecoder,
  conversations: Conversations,
  time: Pick<TimelineTime, 'holding' | 'waitForCapture' | 'captureCaughtUp'>,
  heldAudio: Pick<HeldAudio, 'add'>,
  silenceDuration: () => number,
  pause: Pick<Pause, 'paused' | 'follow'>,
) {
  /** The feed of the connection Capture receives the audio of, if any. */
  let activeFeed: AudioFeed | null = null;
  /** The notifications that came, from any connection, that Capture has yet to take or is taking. */
  let pending = 0;
  /** The most that Capture has run behind the Device's audio since it fell behind by more than the silence duration. */
  let mostBehind: number | null = null;

  /**
   * Capture took the notification that came at `arrivedAt`. While more of the audio waits, the Conversations go by the
   * audio taken, which the clock is ahead of, so that a silence lasts as long as it did in the audio; then by the clock
   * again. The log says when Capture falls behind the Device's audio by more than the silence duration, and when it has
   * caught up.
   */
  function took(arrivedAt: number) {
    const behind = clock.now() - arrivedAt;
    if (mostBehind === null && behind > silenceDuration()) {
      mostBehind = behind;
      logger.write({ level: 'warn', event: 'capture.behind', details: { behindMs: Math.round(behind) } });
    }
    if (mostBehind !== null) mostBehind = Math.max(mostBehind, behind);
    if (pending > 0) {
      time.waitForCapture(arrivedAt);
      return;
    }
    time.captureCaughtUp();
    if (mostBehind !== null) {
      logger.write({ level: 'info', event: 'capture.caughtUp', details: { mostBehindMs: Math.round(mostBehind) } });
      mostBehind = null;
    }
  }

  return {
    /**
     * Starts receiving the audio of the Device just connected, over `link`, the connection that the Audio timeline
     * numbers `connection`; the returned function stops it.
     */
    start(link: LinkConnection, connection: number): Unsubscribe {
      const assembler = createFrameAssembler();
      const decoder = openDecoder();
      const feed = createAudioFeed(conversations, voiceActivity);
      activeFeed = feed;
      const enqueue = createQueue();
      let frames = 0;
      let failures = 0;
      /** Whether the audio stopped for a Pause: the audio that comes after it is dated afresh. */
      let stopped = false;

      /** `paused` says whether the notification came during a Pause. */
      async function take(notification: Uint8Array, arrivedAt: number, paused: boolean) {
        // The notification that completes a frame is the first of the next one: it came as this frame ended.
        const frame = assembler.push(notification);
        // The Device still sends audio during a Pause, which nothing keeps: the frame that the first notification after
        // it completes is the Pause's.
        if (paused) return;
        const afterPause = stopped;
        stopped = false;
        const holding = time.holding;
        // The audio starts when it begins to come, when it comes again after a Pause, or when the Audio timeline goes on
        // with it.
        if (!holding && (!feed.dated || afterPause)) feed.dateNextSample(arrivedAt);
        if (!frame || afterPause) return;
        if (holding) {
          heldAudio.add(connection, arrivedAt, frame);
          frames += 1;
          return;
        }
        const samples = await decoder.decode(frame);
        const drift = feed.keepTime(arrivedAt, samples.length);
        if (drift !== null) {
          logger.write({ level: 'info', event: 'capture.redated', details: { driftMs: Math.round(drift) } });
        }
        frames += 1;
        await feed.take(frame, samples);
      }

      /** Frames that fail could fill the log: the first failure says why, the end of Capture how many there were. */
      function countFailure(error: unknown) {
        failures += 1;
        if (failures === 1) {
          logger.write({ level: 'warn', event: 'capture.failed', details: { reason: reasonOf(error) } });
        }
      }

      async function takeInTurn(notification: Uint8Array, arrivedAt: number, paused: boolean) {
        try {
          await take(notification, arrivedAt, paused);
        } finally {
          pending -= 1;
          took(arrivedAt);
        }
      }

      const unsubscribe = link.subscribe(OMI_SERVICE, AUDIO_DATA, (notification) => {
        const arrivedAt = clock.now();
        const { paused } = pause;
        pending += 1;
        // Asleep, the phone would take this audio only as the Device's next notifications wake it, and fall behind.
        const releaseAwake = keepAwake.acquire();
        enqueue(() => takeInTurn(notification, arrivedAt, paused))
          .catch(countFailure)
          .finally(releaseAwake);
        // The Conversations wait for this audio: their time stands where it came until Capture has taken it. The queue
        // takes it no sooner than once this returns.
        if (pending === 1) time.waitForCapture(arrivedAt);
      });
      // The audio stops where a Pause begins, once Capture has taken what came before: speech cut off ends there, and
      // the Pause counts as silence. While the Audio timeline holds, the audio it catches up with stops where the frames
      // held do.
      const stopFollowingPause = pause.follow(() => {
        enqueue(async () => {
          stopped = true;
          if (time.holding || !feed.dated) return;
          feed.stop();
          await conversations.audioEnded();
        }).catch(countFailure);
      });
      return () => {
        unsubscribe();
        stopFollowingPause();
        if (activeFeed === feed) activeFeed = null;
        enqueue(async () => {
          // The audio that the Audio timeline holds ends where it catches up with it.
          if (feed.dated) await conversations.audioEnded();
          logger.write({
            level: 'info',
            event: 'capture.ended',
            details: { frames, missedNotifications: assembler.missedNotifications, failures },
          });
        }).catch(countFailure);
      };
    },

    /** Forgets the speech going on: if it goes on, Capture finds it again, as if it had just started. */
    restartSpeech() {
      activeFeed?.restartSpeech();
    },
  };
}

export type Capture = ReturnType<typeof createCapture>;
