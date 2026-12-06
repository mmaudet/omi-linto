import { expect } from 'vitest';

import { createEngine, type Engine } from '../src/engine';
import { NodeFiles } from './adapters/node-files';
import { NodeHttp } from './adapters/node-http';
import { NodeSqliteDatabase } from './adapters/node-sqlite-database';
import { createOnnxVoiceActivity } from './adapters/onnx-voice-activity';
import { PendingWork } from './adapters/pending-work';
import { createWasmOpusDecoder } from './adapters/wasm-opus-decoder';
import { FRAME_MS, type OpusFrames } from './fakes/audio';
import { FakeAppExits } from './fakes/fake-app-exits';
import { FakeBackgroundRuntime } from './fakes/fake-background-runtime';
import { FakeBluetooth } from './fakes/fake-bluetooth';
import { FakeConnectivity } from './fakes/fake-connectivity';
import type { FakeDevice } from './fakes/fake-device';
import { FakeDeviceAssociation } from './fakes/fake-device-association';
import { FakeDevicePresence } from './fakes/fake-device-presence';
import { FakeKeepAwake } from './fakes/fake-keep-awake';
import type { FakeLinTo } from './fakes/fake-linto';
import { FakeNotifications } from './fakes/fake-notifications';
import type { FakeAccess } from './fakes/fake-permission';
import { FakeSecureStorage } from './fakes/fake-secure-storage';
import { FakeTelephony } from './fakes/fake-telephony';
import { ManualTimers } from './fakes/manual-timers';
import { MemoryLogger } from './fakes/memory-logger';
import { StallableDecoder } from './fakes/stallable-decoder';

export interface TestEngineOptions {
  /** Where the app stands with the phone's Bluetooth permissions when it starts; granted by default. */
  readonly bluetoothAccess?: FakeAccess;
  /** Where the app stands with the phone's notification permission when it starts; granted by default. */
  readonly notificationAccess?: FakeAccess;
  /** Where the app stands with the phone's Phone permission when it starts; not asked by default. */
  readonly callAccess?: FakeAccess;
  /** The app's database as an earlier run left it, to start the engine again after the app stopped. */
  readonly database?: NodeSqliteDatabase;
  /** The app's files as an earlier run left them, to start the engine again after the app stopped. */
  readonly files?: NodeFiles;
  /** The phone's Bluetooth, with the Devices around it, to start the app again on the same phone. */
  readonly bluetooth?: FakeBluetooth;
  /** The phone's notifications, with their permission, to start the app again on the same phone. */
  readonly notifications?: FakeNotifications;
  /** The phone's calls, with the Phone permission, to start the app again on the same phone. */
  readonly telephony?: FakeTelephony;
  /** The LinTO server that the engine's calls to LinTO reach; without one, they all fail, as without network. */
  readonly linTo?: FakeLinTo;
  /** The phone's secure storage, to start the app again on the same phone. */
  readonly secureStorage?: FakeSecureStorage;
  /** Whether the phone reaches the internet, to start the app again on the same phone. */
  readonly connectivity?: FakeConnectivity;
  /** The ends of the app's process that Android recorded, to start the app again on the same phone. */
  readonly appExits?: FakeAppExits;
  /** What Android reports of the Device's presence, to start the app again on the same phone. */
  readonly devicePresence?: FakeDevicePresence;
  /** Android's association of Devices with the app, to start the app again on the same phone; Android 16 by default. */
  readonly deviceAssociation?: FakeDeviceAssociation;
  /** When the engine starts, in milliseconds since the Unix epoch. */
  readonly startAt?: number;
}

/** The Device sends audio in steps of this many frames, between which time moves on. */
const FRAMES_PER_STEP = 10;

/**
 * Builds and starts a whole engine with test adapters, the way the app does with platform adapters.
 * Tests drive it through its commands and read its state; the fakes stand for the outside world.
 */
export async function createTestEngine(options: TestEngineOptions = {}): Promise<TestEngine> {
  const timers = new ManualTimers(options.startAt);
  const bluetooth = options.bluetooth ?? new FakeBluetooth({ access: options.bluetoothAccess ?? 'granted' });
  bluetooth.useClock(timers);
  const logs = new MemoryLogger();
  const keepAwake = new FakeKeepAwake(logs);
  const work = new PendingWork();
  const database = options.database ?? new NodeSqliteDatabase();
  const files = options.files ?? new NodeFiles();
  const notifications = options.notifications ?? new FakeNotifications(options.notificationAccess ?? 'granted');
  // Android's foreground service ends with the app's process: each start finds none running.
  const background = new FakeBackgroundRuntime(notifications.permission);
  const telephony = options.telephony ?? new FakeTelephony(options.callAccess ?? 'notAsked');
  telephony.useClock(timers);
  const secureStorage = options.secureStorage ?? new FakeSecureStorage();
  const connectivity = options.connectivity ?? new FakeConnectivity();
  const appExits = options.appExits ?? new FakeAppExits();
  const devicePresence = options.devicePresence ?? new FakeDevicePresence();
  const deviceAssociation = options.deviceAssociation ?? new FakeDeviceAssociation();
  deviceAssociation.useBluetooth(bluetooth);
  devicePresence.useAssociation(deviceAssociation);
  const decoder = new StallableDecoder(await createWasmOpusDecoder());
  const engine = createEngine({
    deviceLink: bluetooth,
    timers,
    keepAwake,
    clock: timers,
    logger: logs,
    database,
    files,
    opusDecoder: decoder,
    voiceActivity: await createOnnxVoiceActivity(work),
    notifications,
    background,
    callEvents: telephony,
    secureStorage,
    connectivity,
    http: new NodeHttp(files, work, options.linTo?.origin ?? null),
    appExits,
    devicePresence,
    deviceAssociation,
  });
  await engine.start();

  /** Waits until the engine has processed everything the fakes sent it. */
  async function catchUp(): Promise<void> {
    do await settle();
    while (!work.idle);
  }

  /**
   * The Device hears this audio and sends it as it goes, or keeps it while it is not connected to the phone, as the
   * phone's clock moves on in step.
   */
  async function play(device: FakeDevice, frames: OpusFrames): Promise<void> {
    for (let start = 0; start < frames.length; start += FRAMES_PER_STEP) {
      const step = frames.slice(start, start + FRAMES_PER_STEP);
      for (const frame of step) device.hear(frame);
      await catchUp();
      timers.advance(step.length * FRAME_MS);
      await catchUp();
    }
  }

  /**
   * The Device sends this audio while the engine is too busy to process it: the notifications reach the phone as its
   * clock moves on in step, and the engine gets to them only once the Device has sent it all.
   */
  async function playLate(device: FakeDevice, frames: OpusFrames): Promise<void> {
    for (let start = 0; start < frames.length; start += FRAMES_PER_STEP) {
      const step = frames.slice(start, start + FRAMES_PER_STEP);
      for (const frame of step) device.hear(frame);
      // The notifications arrive, but the speech detection they wait for, which runs outside JavaScript, does not.
      await Promise.resolve();
      timers.advance(step.length * FRAME_MS);
    }
    await catchUp();
  }

  /**
   * The user force-stops the app and opens it again: Android ends the app's connections without telling it, and a
   * new engine starts on the same phone, with the same database and files, where the clock stood.
   */
  function restart(): Promise<TestEngine> {
    bluetooth.appStopped();
    telephony.appStopped();
    connectivity.appStopped();
    devicePresence.appStopped();
    return createTestEngine({
      ...options,
      database,
      files,
      bluetooth,
      notifications,
      telephony,
      secureStorage,
      connectivity,
      appExits,
      devicePresence,
      deviceAssociation,
      startAt: timers.now(),
    });
  }

  return {
    engine,
    bluetooth,
    timers,
    keepAwake,
    logs,
    database,
    files,
    notifications,
    background,
    telephony,
    secureStorage,
    connectivity,
    decoder,
    play,
    playLate,
    catchUp,
    restart,
  };
}

export interface TestEngine {
  readonly engine: Engine;
  readonly bluetooth: FakeBluetooth;
  readonly timers: ManualTimers;
  readonly keepAwake: FakeKeepAwake;
  readonly logs: MemoryLogger;
  readonly notifications: FakeNotifications;
  readonly background: FakeBackgroundRuntime;
  readonly telephony: FakeTelephony;
  readonly database: NodeSqliteDatabase;
  readonly files: NodeFiles;
  readonly secureStorage: FakeSecureStorage;
  readonly connectivity: FakeConnectivity;
  /** The phone's Opus decoding, which a test can stall. */
  readonly decoder: StallableDecoder;
  play(device: FakeDevice, frames: OpusFrames): Promise<void>;
  playLate(device: FakeDevice, frames: OpusFrames): Promise<void>;
  catchUp(): Promise<void>;
  restart(): Promise<TestEngine>;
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

/**
 * The Device writes the time of each record in whole seconds, once the record is full: the Conversations cut from
 * retrieved audio are dated to this precision.
 */
export const RECORD_TIME_TOLERANCE_MS = 1_000;

/**
 * A closed Conversation with its audio, not a Call, which started at `startedAt` and lasted `durationMs`, as Capture
 * can tell, or for its start to `startTolerance`.
 */
export function closedConversation(startedAt: number, durationMs: number, startTolerance?: number) {
  return {
    id: expect.any(Number),
    startedAt: around(startedAt, startTolerance),
    durationMs: around(durationMs),
    state: 'pending',
    audioUri: expect.any(String),
    call: false,
    approximateDate: false,
  };
}

/** What the user does on the Device screen: scan, then pair the Device found. */
export async function scanAndPair(engine: Engine, device: FakeDevice): Promise<void> {
  await engine.commands.startScan();
  await settle();
  await engine.commands.pair(device.id);
  await settle();
}
