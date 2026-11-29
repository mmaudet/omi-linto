import { createAudioFeed, type AudioFeed } from './audio-feed';
import type { Conversations } from './conversations';
import type { LinkConnection, Unsubscribe } from './device-link';
import type { EnginePorts } from './engine';
import { reasonOf } from './errors';
import type { HeldAudio } from './held-audio';
import { AUDIO_DATA, OMI_SERVICE, createFrameAssembler } from './omi';
import type { OpusDecoder } from './opus';
import { createQueue } from './queue';
import type { TimelineTime } from './timeline-time';

/**
 * Capture: receives the connected Device's audio, decodes it with a decoder of its own for each connection, and hands
 * it to the Conversations, dated by the phone's clock as it comes. While the Audio timeline holds, until the audio from
 * before has come back, it holds the frames instead, for the timeline to catch up with.
 */
export function createCapture(
  { voiceActivity, clock, logger }: EnginePorts,
  openDecoder: () => OpusDecoder,
  conversations: Conversations,
  time: Pick<TimelineTime, 'holding'>,
  heldAudio: Pick<HeldAudio, 'add'>,
) {
  /** The feed of the connection Capture receives the audio of, if any. */
  let activeFeed: AudioFeed | null = null;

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

      async function take(notification: Uint8Array, arrivedAt: number) {
        const holding = time.holding;
        // The audio starts when it begins to come, or when the Audio timeline goes on with it.
        if (!holding && !feed.dated) feed.dateNextSample(arrivedAt);
        const frame = assembler.push(notification);
        if (!frame) return;
        // The notification that completes a frame is the first of the next one: it came as this frame ended.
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

      const unsubscribe = link.subscribe(OMI_SERVICE, AUDIO_DATA, (notification) => {
        const arrivedAt = clock.now();
        enqueue(() => take(notification, arrivedAt)).catch(countFailure);
      });
      return () => {
        unsubscribe();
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
