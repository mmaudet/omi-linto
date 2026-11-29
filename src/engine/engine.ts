import { keepCaptureRunning } from './background';
import type { BackgroundRuntime } from './background-runtime';
import { watchBatteryLevel } from './battery-alert';
import { createCapture } from './capture';
import type { Clock } from './clock';
import { createConversations } from './conversations';
import { migrate, type Database } from './database';
import { createDeviceController, initialDeviceState } from './device';
import type { DeviceLink } from './device-link';
import type { Files } from './files';
import type { Logger } from './logger';
import type { Notifications } from './notifications';
import { shareDecoder, type OpusDecoder } from './opus';
import { createRetrieval } from './retrieval';
import { createRetrievedAudio } from './retrieved-audio';
import { createSettings, initialSettings, type SilenceDuration } from './settings';
import type { EngineState } from './state';
import { createStore, type Store } from './store';
import type { Timers } from './timers';
import type { VoiceActivity } from './voice-activity';

export interface EnginePorts {
  readonly deviceLink: DeviceLink;
  readonly timers: Timers;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly database: Database;
  readonly files: Files;
  readonly opusDecoder: OpusDecoder;
  readonly voiceActivity: VoiceActivity;
  readonly notifications: Notifications;
  readonly background: BackgroundRuntime;
}

export interface EngineCommands {
  /** Reads Bluetooth access again, for when the user may have changed it in the phone's settings. */
  checkBluetoothAccess(): Promise<void>;
  /** Shows the system's Bluetooth permission dialog; the UI explains why first. */
  requestBluetoothAccess(): Promise<void>;
  /** Reads notification access again, for when the user may have changed it in the phone's settings. */
  checkNotificationAccess(): Promise<void>;
  /** Shows the system's notification permission dialog; the UI explains why first. */
  requestNotificationAccess(): Promise<void>;
  startScan(): Promise<void>;
  /** Chooses this Device as the user's and connects to it. */
  pair(deviceId: string): Promise<void>;
  /** Closes the Conversation in progress now, without waiting for the silence. Speech that goes on opens the next. */
  closeConversation(): Promise<void>;
  /** Changes how long a silence closes the Conversation in progress after, the one going on included. */
  setSilenceDuration(duration: SilenceDuration): Promise<void>;
}

export interface Engine {
  /**
   * Opens the database, then reads where the phone stands (Bluetooth access and status, notification access),
   * before the UI shows anything that depends on it.
   */
  start(): Promise<void>;
  getState(): EngineState;
  subscribe(listener: () => void): () => void;
  readonly commands: EngineCommands;
}

export function createEngine(ports: EnginePorts): Engine {
  const store = createStore<EngineState>({
    device: initialDeviceState,
    retrieval: null,
    notificationAccess: 'unknown',
    conversations: [],
    settings: initialSettings,
  });
  const notificationAccess = slice(store, 'notificationAccess');
  const settings = createSettings(ports, slice(store, 'settings'));
  const silenceDuration = () => store.get().settings.silenceDurationMs;
  const conversations = createConversations(ports, slice(store, 'conversations'), silenceDuration);
  const openDecoder = shareDecoder(ports.opusDecoder);
  const capture = createCapture(ports, openDecoder, conversations);
  const retrievedAudio = createRetrievedAudio(ports, openDecoder, conversations, silenceDuration);
  const retrieval = createRetrieval(ports, slice(store, 'retrieval'), retrievedAudio);
  const device = createDeviceController(ports, slice(store, 'device'), (connection) => {
    const stopCapture = capture.start(connection);
    const stopRetrieval = retrieval.start(connection);
    return () => {
      stopRetrieval();
      stopCapture();
    };
  });
  watchBatteryLevel(ports, slice(store, 'device'));
  keepCaptureRunning(ports, store);

  async function checkNotificationAccess() {
    const access = await ports.notifications.checkAccess();
    notificationAccess.update(() => access);
  }

  return {
    async start() {
      await migrate(ports.database);
      await settings.load();
      await conversations.load();
      // The Device first: reconnecting to it does not wait on notifications.
      await device.start();
      await checkNotificationAccess();
    },
    getState: store.get,
    subscribe: store.subscribe,
    commands: {
      checkBluetoothAccess: device.checkBluetoothAccess,
      requestBluetoothAccess: device.requestBluetoothAccess,
      checkNotificationAccess,
      async requestNotificationAccess() {
        const access = await ports.notifications.requestAccess();
        notificationAccess.update(() => access);
      },
      startScan: device.startScan,
      pair: device.pair,
      async closeConversation() {
        capture.restartSpeech();
        await conversations.closeConversation();
      },
      async setSilenceDuration(duration) {
        await settings.setSilenceDuration(duration);
        await conversations.silenceDurationChanged();
      },
    },
  };
}

/** A view on one part of the engine state, for the module that owns that part. */
function slice<K extends keyof EngineState>(store: Store<EngineState>, key: K): Store<EngineState[K]> {
  return {
    get: () => store.get()[key],
    update: (change) => store.update((state) => {
      const next = change(state[key]);
      return next === state[key] ? state : { ...state, [key]: next };
    }),
    subscribe: store.subscribe,
  };
}
