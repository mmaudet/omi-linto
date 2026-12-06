/**
 * The voice activity port: one step of the Silero VAD model (snakers4/silero-vad v6.2.3, silero_vad.onnx), the
 * same model on the phone and in tests. The engine keeps the model's state and context between steps.
 */
export interface VoiceActivity {
  /**
   * The probability that a window of audio holds speech. `input` holds the last 64 samples of the previous window
   * followed by the 512 samples of this one, at 16 kHz; `state` is the model's state after the previous window,
   * 2 × 1 × 128 values. Resolves with the probability and the model's new state.
   */
  predict(input: Float32Array, state: Float32Array): Promise<{ readonly probability: number; readonly state: Float32Array }>;
}

/** Where speech starts or ends, in samples from the start of the audio. */
export interface SpeechEvent {
  readonly kind: 'start' | 'end';
  readonly sample: number;
}

// Silero's own rules for audio that comes as it is captured, with its defaults (VADIterator in silero-vad v6.2.3,
// src/silero_vad/utils_vad.py).
const WINDOW = 512;
const CONTEXT = 64;
const STATE_SIZE = 2 * 1 * 128;
const THRESHOLD = 0.5;
/** Below this, a window is silence; between the two thresholds, it changes nothing. */
const NEGATIVE_THRESHOLD = THRESHOLD - 0.15;
/** Speech ends after 100 ms of silence... */
const MIN_SILENCE_SAMPLES = 1_600;
/** ...and each span of speech is padded by 30 ms on both sides. */
const SPEECH_PAD_SAMPLES = 480;

/** Finds where speech starts and ends in 16 kHz audio, as it comes. */
export function createSpeechDetector(model: VoiceActivity) {
  let state: Float32Array = new Float32Array(STATE_SIZE);
  let context = new Float32Array(CONTEXT);
  /** Audio received but not yet a whole window. */
  let pending = new Float32Array(0);
  /** Samples heard in whole windows. */
  let heard = 0;
  let speaking = false;
  /** Where the silence that may end the speech began, or null while the speech goes on. */
  let silenceFrom: number | null = null;

  function judge(probability: number): SpeechEvent | null {
    if (probability >= THRESHOLD) {
      silenceFrom = null;
      if (speaking) return null;
      speaking = true;
      return { kind: 'start', sample: Math.max(0, heard - WINDOW - SPEECH_PAD_SAMPLES) };
    }
    if (!speaking || probability >= NEGATIVE_THRESHOLD) return null;
    silenceFrom ??= heard;
    if (heard - silenceFrom < MIN_SILENCE_SAMPLES) return null;
    const end = silenceFrom - WINDOW + SPEECH_PAD_SAMPLES;
    speaking = false;
    silenceFrom = null;
    return { kind: 'end', sample: end };
  }

  return {
    /** Takes the next samples of the audio, and tells where speech started or ended in the windows they completed. */
    async push(samples: Float32Array): Promise<SpeechEvent[]> {
      const audio = new Float32Array(pending.length + samples.length);
      audio.set(pending);
      audio.set(samples, pending.length);
      const events: SpeechEvent[] = [];
      let offset = 0;
      for (; offset + WINDOW <= audio.length; offset += WINDOW) {
        const input = new Float32Array(CONTEXT + WINDOW);
        input.set(context);
        input.set(audio.subarray(offset, offset + WINDOW), CONTEXT);
        const result = await model.predict(input, state);
        state = result.state;
        context = input.slice(WINDOW);
        heard += WINDOW;
        const event = judge(result.probability);
        if (event) events.push(event);
      }
      pending = audio.slice(offset);
      return events;
    },

    /** Forgets the speech going on: if it goes on, the next window that holds speech starts it again. */
    restart() {
      speaking = false;
      silenceFrom = null;
    },

    /**
     * Starts over, for audio that does not follow the audio before, as after a Pause: forgets the speech going on, the
     * audio not yet judged, and what the model drew from the audio before (VADIterator.reset_states in silero-vad).
     */
    reset() {
      state = new Float32Array(STATE_SIZE);
      context = new Float32Array(CONTEXT);
      heard += pending.length;
      pending = new Float32Array(0);
      speaking = false;
      silenceFrom = null;
    },
  };
}

export type SpeechDetector = ReturnType<typeof createSpeechDetector>;
