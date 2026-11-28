/** The Device encodes its audio as Opus at 16 kHz, mono, in frames of 20 ms. */
export const SAMPLE_RATE = 16_000;

/** The Opus decoding port. */
export interface OpusDecoder {
  /** One of the Device's frames, as samples between -1 and 1 at 16 kHz. Frames must come in the order they were sent. */
  decode(frame: Uint8Array): Promise<Float32Array>;
}
