import type { OpusDecoder, VoiceActivity } from '@/engine';

import { decodeOpus, predictVoiceActivity } from '../../modules/audio';

/** Opus decoding on the phone: MediaCodec, through the app's audio module (modules/audio). */
export const mediaCodecOpusDecoder: OpusDecoder = { decode: decodeOpus };

/** Voice activity on the phone: Silero VAD through ONNX Runtime, in the app's audio module (modules/audio). */
export const onnxVoiceActivity: VoiceActivity = { predict: predictVoiceActivity };
