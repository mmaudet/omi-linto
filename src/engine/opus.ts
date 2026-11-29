import { createQueue } from './queue';

/** The Device encodes its audio as Opus at 16 kHz, mono, in frames of 20 ms. */
export const SAMPLE_RATE = 16_000;

/** The Opus decoding port: the phone's one decoder, whose state carries from one frame to the next. */
export interface OpusDecoder {
  /** One of the Device's frames, as samples between -1 and 1 at 16 kHz. Frames must come in the order they were sent. */
  decode(frame: Uint8Array): Promise<Float32Array>;
}

/** 20 ms of digital silence, as the Device's encoder sends it (CELT only, 16 kHz, mono). */
export const SILENT_FRAME = Uint8Array.of(0xb8, 0xff, 0xfe);

/**
 * How many of its last frames a sequence decodes again when it takes the decoder back from another one: 80 ms, after
 * which a decoder has converged (RFC 7845, 4.6, on pre-skip and pre-roll).
 */
const PRE_ROLL_FRAMES = 4;

/**
 * Lets several sequences of frames, such as Capture's and Retrieval's, take turns on the phone's one decoder: each call
 * of the returned function opens a decoder for one sequence. Frames from two sequences would mix up the decoder's
 * state, so a sequence that takes the decoder from another one first has its last frames decoded again, or silence
 * if it has none yet.
 */
export function shareDecoder(decoder: OpusDecoder): () => OpusDecoder {
  const enqueue = createQueue();
  /** The sequence whose frames the decoder decoded last. */
  let holder: object | null = null;
  return () => {
    const sequence = {};
    let recent: readonly Uint8Array[] = Array.from({ length: PRE_ROLL_FRAMES }, () => SILENT_FRAME);
    return {
      decode: (frame) =>
        enqueue(async () => {
          if (holder !== null && holder !== sequence) {
            // Only the decoder's state matters here: a frame that fails now failed in its turn too.
            for (const earlier of recent) await decoder.decode(earlier).catch(() => undefined);
          }
          holder = sequence;
          recent = [...recent.slice(1), frame];
          return decoder.decode(frame);
        }),
    };
  };
}
