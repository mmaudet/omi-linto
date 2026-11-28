import { OpusDecoder as WasmDecoder } from 'opus-decoder';

import type { OpusDecoder } from '../../src/engine';

/** The Opus decoding port on Node: libopus compiled to WebAssembly, asked for 16 kHz mono. */
export async function createWasmOpusDecoder(): Promise<OpusDecoder> {
  const decoder = new WasmDecoder({ sampleRate: 16_000, channels: 1, preSkip: 0 });
  await decoder.ready;
  return {
    async decode(frame) {
      const { channelData, samplesDecoded, errors } = decoder.decodeFrame(frame);
      const [error] = errors;
      if (error) throw new Error(error.message);
      return (channelData[0] ?? new Float32Array(0)).slice(0, samplesDecoded);
    },
  };
}
