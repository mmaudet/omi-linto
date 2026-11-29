import { InferenceSession, Tensor } from 'onnxruntime-node';

import type { VoiceActivity } from '../../src/engine';
import type { PendingWork } from './pending-work';

/** The model the phone runs too: the app bundles this very file. */
const MODEL = new URL('../../modules/audio/models/silero_vad.onnx', import.meta.url);

let session: Promise<InferenceSession> | null = null;

/**
 * The voice activity port on Node: Silero VAD through onnxruntime-node. One session serves every test, since
 * the model's state travels with each call.
 */
export async function createOnnxVoiceActivity(work: PendingWork): Promise<VoiceActivity> {
  // One thread: the model is tiny, and vitest runs each test file at once in a process of its own, whose threads would
  // otherwise each take as many cores as the machine has.
  session ??= InferenceSession.create(MODEL.pathname, { intraOpNumThreads: 1, interOpNumThreads: 1 });
  const model = await session;
  const sampleRate = new Tensor('int64', BigInt64Array.of(16_000n), []);
  return {
    predict(input, state) {
      const run = model.run({
        input: new Tensor('float32', input, [1, input.length]),
        state: new Tensor('float32', state, [2, 1, 128]),
        sr: sampleRate,
      });
      return work.track(
        run.then((outputs) => ({
          probability: floats(outputs, 'output')[0] ?? 0,
          state: floats(outputs, 'stateN'),
        })),
      );
    },
  };
}

/** One of the model's outputs, which are all float32. */
function floats(outputs: InferenceSession.ReturnType, name: string): Float32Array {
  const data = outputs[name]?.data;
  if (!(data instanceof Float32Array)) throw new Error(`The model gave no float32 output named ${name}`);
  return data;
}
