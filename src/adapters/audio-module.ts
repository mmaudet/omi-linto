import type { OpusDecoder, VoiceActivity } from '@/engine';

import { decodeOpus, predictVoiceActivity } from '../../modules/audio';

/**
 * Opus decoding on the phone: libopus, through the app's audio module (modules/audio). The module decodes on the spot;
 * a frame it cannot decode becomes a rejection, as the port expects.
 */
export const libopusDecoder: OpusDecoder = {
  async decode(frame) {
    return decodeOpus(frame);
  },
};

/** Voice activity on the phone: Silero VAD through ONNX Runtime, in the app's audio module (modules/audio). */
export const onnxVoiceActivity: VoiceActivity = { predict: predictVoiceActivity };
