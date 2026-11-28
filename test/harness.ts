import { DatabaseSync } from 'node:sqlite';
import { expect } from 'vitest';

import { createEngine, type Engine } from '../src/engine';
import { createNodeSqliteDatabase } from './adapters/node-sqlite-database';
import { createOnnxVoiceActivity } from './adapters/onnx-voice-activity';
import { PendingWork } from './adapters/pending-work';
import { createWasmOpusDecoder } from './adapters/wasm-opus-decoder';
import { FRAME_MS, type OpusFrames } from './fakes/audio';
import { FakeBluetooth, type FakeAccess } from './fakes/fake-bluetooth';
import type { FakeDevice } from './fakes/fake-device';
import { ManualTimers } from './fakes/manual-timers';
import { MemoryLogger } from './fakes/memory-logger';

export interface TestEngineOptions {
  /** Where the app stands with the phone's Bluetooth permissions when it starts; granted by default. */
  readonly bluetoothAccess?: FakeAccess;
  /** The app's database as an earlier run left it, to start the engine again after the app stopped. */
  readonly database?: DatabaseSync;
}

/** The Device sends audio in steps of this many frames, between which time moves on. */
const FRAMES_PER_STEP = 10;

/**
 * Builds and starts a whole engine with test adapters, the way the app does with platform adapters.
 * Tests drive it through its commands and read its state; the fakes stand for the outside world.
 */
export async function createTestEngine(options: TestEngineOptions = {}) {
  const bluetooth = new FakeBluetooth({ access: options.bluetoothAccess ?? 'granted' });
  const timers = new ManualTimers();
  const logs = new MemoryLogger();
  const work = new PendingWork();
  const database = options.database ?? new DatabaseSync(':memory:');
  const engine = createEngine({
    deviceLink: bluetooth,
    timers,
    clock: timers,
    logger: logs,
    database: createNodeSqliteDatabase(database),
    opusDecoder: await createWasmOpusDecoder(),
    voiceActivity: await createOnnxVoiceActivity(work),
  });
  await engine.start();

  /** Waits until the engine has processed everything the fakes sent it. */
  async function catchUp(): Promise<void> {
    do await settle();
    while (!work.idle);
  }

  /** The Device captures this audio and sends it as it goes, while the phone's clock moves on in step. */
  async function play(device: FakeDevice, frames: OpusFrames): Promise<void> {
    for (let start = 0; start < frames.length; start += FRAMES_PER_STEP) {
      const step = frames.slice(start, start + FRAMES_PER_STEP);
      for (const frame of step) device.sendAudio(frame);
      await catchUp();
      timers.advance(step.length * FRAME_MS);
      await catchUp();
    }
  }

  return { engine, bluetooth, timers, logs, database, play, catchUp };
}

/** Lets every pending Bluetooth event and promise run. The fakes never use timers, so one macrotask turn is enough. */
export function settle(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/**
 * The voice activity model hears audio in 32 ms windows and pads each span of speech by 30 ms, so the times it
 * finds only match the fixtures' measured times to this precision.
 */
const TOLERANCE_MS = 100;

/** A time in milliseconds close to `expected`: by default, as close as the voice activity model can tell. */
export function around(expected: number, toleranceMs = TOLERANCE_MS) {
  return expect.toSatisfy(
    (actual: unknown) => typeof actual === 'number' && Math.abs(actual - expected) <= toleranceMs,
    `within ${toleranceMs} ms of ${expected}`,
  );
}

/** What the user does on the Device screen: scan, then pair the Device found. */
export async function scanAndPair(engine: Engine, device: FakeDevice): Promise<void> {
  await engine.commands.startScan();
  await settle();
  await engine.commands.pair(device.id);
  await settle();
}
