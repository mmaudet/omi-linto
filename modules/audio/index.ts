import { requireNativeModule } from 'expo';

/** The native side takes and returns the bytes of 32-bit floats, in the phone's byte order. */
interface OmiLintoAudio {
  decodeOpus(frame: Uint8Array): Uint8Array;
  predictVoiceActivity(input: Uint8Array, state: Uint8Array): Promise<Uint8Array>;
}

const native = requireNativeModule<OmiLintoAudio>('OmiLintoAudio');

/**
 * One of the Device's Opus frames, decoded by libopus to samples at 16 kHz, full scale at ±1. Synchronous, on the
 * JavaScript thread; throws on a frame libopus cannot decode, and the next frame starts from a new decoder.
 */
export function decodeOpus(frame: Uint8Array): Float32Array {
  return floats(native.decodeOpus(frame));
}

/** One step of Silero VAD: the probability that `input` holds speech, and the model's next state. */
export async function predictVoiceActivity(
  input: Float32Array,
  state: Float32Array,
): Promise<{ probability: number; state: Float32Array }> {
  const output = floats(await native.predictVoiceActivity(bytes(input), bytes(state)));
  return { probability: output[0] ?? 0, state: output.subarray(1) };
}

function bytes(samples: Float32Array): Uint8Array {
  return new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
}

/** The native side returns a new Uint8Array at the start of its own buffer, so the floats are aligned. */
function floats(bytes: Uint8Array): Float32Array {
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / Float32Array.BYTES_PER_ELEMENT);
}
