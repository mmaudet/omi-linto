import type { Conversations } from './conversations';
import { SAMPLE_RATE } from './opus';
import { pauseBetween, type PausePeriod } from './pause';
import { createSpeechDetector, type VoiceActivity } from './voice-activity';

const SAMPLES_PER_MS = SAMPLE_RATE / 1000;

/**
 * How far counting samples may drift from the time a clock gives the audio before the audio is dated by the clock
 * again. Well above how late the phone receives the Device's audio (it holds at most 640 ms of audio while it waits to
 * send it, NETWORK_RING_BUF_SIZE in its firmware's config.h), and above how roughly the Device dates the audio it keeps
 * (in whole seconds, up to a second after the last frame of a record, STORAGE_PACK_IDLE_FLUSH_MS in its transport.c).
 */
const MAX_DRIFT_MS = 2_000;

/** A sample of the audio, and when the Device captured it, in milliseconds since the Unix epoch. */
interface Anchor {
  readonly sample: number;
  readonly time: number;
}

/**
 * Hands the Device's audio to the Conversations, frame by frame, with the speech found in it, dated. Counting samples
 * from the time the audio is first dated keeps the times exact; but audio that never came leaves every later time
 * early, until the audio is dated again (`keepTime`). The Device records nothing in silences: its firmware puts the
 * microphone to sleep after 10 s of silence (CONFIG_OMI_VAD_HOLD_MS in its omi.conf) and wakes it on sound. Audio is
 * also lost when the phone misses notifications or the Device drops frames.
 */
export function createAudioFeed(conversations: Conversations, voiceActivity: VoiceActivity) {
  const detector = createSpeechDetector(voiceActivity);
  const anchors: Anchor[] = [];
  /** Samples handed over so far. */
  let fed = 0;

  function timeOf(sample: number): number {
    let anchor = anchors[0];
    if (!anchor) throw new Error('The audio is not dated');
    for (const later of anchors) if (later.sample <= sample) anchor = later;
    return anchor.time + (sample - anchor.sample) / SAMPLES_PER_MS;
  }

  /**
   * The audio stops here, where a Pause began, which counts as silence: speech cut off ends there, and the audio after
   * does not follow it, so the detector starts over.
   */
  async function stopForPause() {
    detector.reset();
    await conversations.audioEnded();
  }

  return {
    /** Whether the audio has been dated yet. */
    get dated(): boolean {
      return anchors.length > 0;
    },

    /** Dates the audio from the next sample on as starting at `time`. */
    dateNextSample(time: number) {
      anchors.push({ sample: fed, time });
    },

    /**
     * Dates the next `samples` samples by a clock that says they end at `end`, unless the audio is dated already and
     * counting has not drifted from the clock by more than MAX_DRIFT_MS. Returns the drift corrected, if any.
     */
    keepTime(end: number, samples: number): number | null {
      const drift = anchors.length > 0 ? end - timeOf(fed + samples) : null;
      if (drift !== null && Math.abs(drift) <= MAX_DRIFT_MS) return null;
      anchors.push({ sample: fed, time: end - samples / SAMPLES_PER_MS });
      return drift;
    },

    /** Where the audio handed over so far ends, by counting, once `samples` more samples are handed over. */
    endAfter(samples: number): number {
      return timeOf(fed + samples);
    },

    /**
     * Hands over the next frame, `samples` as decoded, then the speech the detector found once it heard them.
     * `approximate` says that the frame's time is an estimate.
     */
    async take(opus: Uint8Array, samples: Float32Array, approximate = false) {
      const start = timeOf(fed);
      fed += samples.length;
      // The frame first: the speech found in it may open a Conversation that starts before it.
      await conversations.heard({ opus, start, end: timeOf(fed) }, approximate);
      for (const event of await detector.push(samples)) {
        const at = timeOf(event.sample);
        if (event.kind === 'start') await conversations.speechStarted(at);
        else await conversations.speechEnded(at);
      }
    },

    /** Forgets the speech going on: if it goes on, the detector finds it again, as if it had just started. */
    restartSpeech() {
      detector.restart();
    },

    stopForPause,

    /**
     * Before audio that starts at `next`: if one of `pauses` began since the audio handed over so far ended, the audio
     * stopped there.
     */
    async stopAtPause(next: number, pauses: readonly PausePeriod[]) {
      if (anchors.length > 0 && pauseBetween(pauses, timeOf(fed), next)) await stopForPause();
    },
  };
}

export type AudioFeed = ReturnType<typeof createAudioFeed>;
