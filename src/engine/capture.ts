import type { Conversations } from './conversations';
import type { LinkConnection, Unsubscribe } from './device-link';
import type { EnginePorts } from './engine';
import { reasonOf } from './errors';
import { AUDIO_DATA, OMI_SERVICE, createFrameAssembler } from './omi';
import { SAMPLE_RATE } from './opus';
import { createQueue } from './queue';
import { createSpeechDetector, type SpeechDetector } from './voice-activity';

const SAMPLES_PER_MS = SAMPLE_RATE / 1000;

/**
 * How far the count of samples may drift from the phone's clock before the audio is dated by the clock again. Well
 * above the delays of delivery: the Device holds at most 640 ms of audio while it waits to send it
 * (NETWORK_RING_BUF_SIZE in its firmware's config.h).
 */
const MAX_DRIFT_MS = 2_000;

/** A sample of the audio, and when the Device captured it, in milliseconds since the Unix epoch. */
interface Anchor {
  readonly sample: number;
  readonly time: number;
}

/**
 * When the Device captured each sample of the audio. Counting samples from the moment the audio began to come keeps
 * the times exact; but audio that never comes leaves every later time early, until `redate` dates the audio by the
 * clock again. The Device sends no audio in silences: its firmware puts the microphone to sleep after 10 s of silence
 * (CONFIG_OMI_VAD_HOLD_MS in its omi.conf) and wakes it on sound. Audio is also lost when the phone misses
 * notifications or the Device drops frames.
 */
function createAudioClock(start: number) {
  const anchors: Anchor[] = [];
  return {
    timeOf(sample: number): number {
      let anchor: Anchor = { sample: 0, time: start };
      for (const later of anchors) if (later.sample <= sample) anchor = later;
      return anchor.time + (sample - anchor.sample) / SAMPLES_PER_MS;
    },
    /** Dates the audio from `sample` on as starting at `time`. */
    redate(sample: number, time: number) {
      anchors.push({ sample, time });
    },
  };
}

/** Capture: receives the connected Device's audio, decodes it and finds the speech in it for the Conversations. */
export function createCapture(
  { opusDecoder, voiceActivity, clock, logger }: EnginePorts,
  conversations: Conversations,
) {
  /** The speech detector of the connection Capture receives the audio of, if any. */
  let activeDetector: SpeechDetector | null = null;

  return {
    /** Starts receiving the audio of the Device just connected; the returned function stops it. */
    start(connection: LinkConnection): Unsubscribe {
      const assembler = createFrameAssembler();
      const detector = createSpeechDetector(voiceActivity);
      activeDetector = detector;
      const enqueue = createQueue();
      let audioClock: ReturnType<typeof createAudioClock> | null = null;
      /** Samples decoded so far. */
      let decoded = 0;
      let frames = 0;
      let failures = 0;

      async function take(notification: Uint8Array, arrivedAt: number) {
        const times = (audioClock ??= createAudioClock(arrivedAt));
        const frame = assembler.push(notification);
        if (!frame) return;
        const samples = await opusDecoder.decode(frame);
        // The notification that completes a frame is the first of the next one: it came as this frame ended.
        const drift = arrivedAt - times.timeOf(decoded + samples.length);
        if (Math.abs(drift) > MAX_DRIFT_MS) {
          times.redate(decoded, arrivedAt - samples.length / SAMPLES_PER_MS);
          logger.write({ level: 'info', event: 'capture.redated', details: { driftMs: Math.round(drift) } });
        }
        const start = times.timeOf(decoded);
        frames += 1;
        decoded += samples.length;
        // The frame first: the speech found in it may open a Conversation that starts before it.
        await conversations.heard({ opus: frame, start, end: times.timeOf(decoded) });
        for (const event of await detector.push(samples)) {
          const at = times.timeOf(event.sample);
          if (event.kind === 'start') await conversations.speechStarted(at);
          else await conversations.speechEnded(at);
        }
      }

      /** Frames that fail could fill the log: the first failure says why, the end of Capture how many there were. */
      function countFailure(error: unknown) {
        failures += 1;
        if (failures === 1) {
          logger.write({ level: 'warn', event: 'capture.failed', details: { reason: reasonOf(error) } });
        }
      }

      const unsubscribe = connection.subscribe(OMI_SERVICE, AUDIO_DATA, (notification) => {
        const arrivedAt = clock.now();
        enqueue(() => take(notification, arrivedAt)).catch(countFailure);
      });
      return () => {
        unsubscribe();
        if (activeDetector === detector) activeDetector = null;
        enqueue(async () => {
          await conversations.captureEnded();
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
      activeDetector?.restart();
    },
  };
}
