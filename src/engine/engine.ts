import type { AppExits } from './app-exits';
import { createAudioTimeline } from './audio-timeline';
import { keepCaptureRunning } from './background';
import type { BackgroundRuntime } from './background-runtime';
import { watchBatteryLevel } from './battery-alert';
import { createCallDetection } from './call-detection';
import type { CallEvents } from './call-events';
import { createCapture } from './capture';
import type { Clock } from './clock';
import type { Connectivity } from './connectivity';
import { createConversations } from './conversations';
import { migrate, type Database } from './database';
import { createDeviceController, initialDeviceState } from './device';
import type { DeviceAssociation } from './device-association';
import { followDeviceButton } from './device-button';
import type { DeviceLink } from './device-link';
import type { DevicePresence } from './device-presence';
import { reasonOf } from './errors';
import { logAppExits } from './exit-log';
import type { Files } from './files';
import { createHeldAudio } from './held-audio';
import type { Http } from './http';
import type { KeepAwake } from './keep-awake';
import type { TokenCheck } from './linto';
import type { Logger } from './logger';
import { createLostAudio } from './lost-audio';
import type { Notifications } from './notifications';
import { shareDecoder, type OpusDecoder } from './opus';
import { createPause } from './pause';
import { followDevicePresence } from './presence-log';
import { createRetrieval } from './retrieval';
import { createRetrievedAudio } from './retrieved-audio';
import type { SecureStorage } from './secure-storage';
import { createSettings, initialSettings, type SilenceDuration } from './settings';
import type { EngineState, Segment } from './state';
import { createStore, type Store } from './store';
import { createTimelineTime } from './timeline-time';
import type { Timers } from './timers';
import { createTranscription, initialTranscription } from './transcription';
import type { VoiceActivity } from './voice-activity';

export interface EnginePorts {
  readonly deviceLink: DeviceLink;
  readonly timers: Timers;
  readonly keepAwake: KeepAwake;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly database: Database;
  readonly files: Files;
  readonly opusDecoder: OpusDecoder;
  readonly voiceActivity: VoiceActivity;
  readonly notifications: Notifications;
  readonly background: BackgroundRuntime;
  readonly callEvents: CallEvents;
  readonly secureStorage: SecureStorage;
  readonly connectivity: Connectivity;
  readonly http: Http;
  readonly appExits: AppExits;
  readonly devicePresence: DevicePresence;
  readonly deviceAssociation: DeviceAssociation;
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
  /**
   * Shows Android's dialog to associate the paired Device with the app, while the association is offered: Android can
   * then start the app again when the Device comes back in range. The Device disconnects while Android looks for it.
   */
  associateDevice(): Promise<void>;
  /** The user chose « Not now »: the app no longer offers to associate the paired Device with it. */
  declineAssociation(): Promise<void>;
  /** Closes the Conversation in progress now, without waiting for the silence. Speech that goes on opens the next. */
  closeConversation(): Promise<void>;
  /** Changes how long a silence closes the Conversation in progress after, the one going on included. */
  setSilenceDuration(duration: SilenceDuration): Promise<void>;
  /** Reads the Phone permission again, for when the user may have changed it in the phone's settings. */
  checkCallAccess(): Promise<void>;
  /**
   * Turns call detection on or off. Turning it on shows the system's dialog for the Phone permission first, unless the
   * app has it; the UI explains why before. It stays off if the user refuses. Turning it off ends a call going on.
   */
  setCallDetection(on: boolean): Promise<void>;
  /**
   * Checks the LinTO token with LinTO and, if LinTO accepts it, keeps it in secure storage in place of the one kept:
   * the closed Conversations are then transcribed with it. Resolves with what the check found.
   */
  setLinToToken(token: string): Promise<TokenCheck>;
  /** Forgets the LinTO token: Conversations then wait as pending. */
  removeLinToToken(): Promise<void>;
  /** Pauses: the phone keeps nothing of what the Device hears, and the Device turns its microphone down. */
  pause(): Promise<void>;
  /** Ends the Pause: the Device's microphone gets its gain back, and the phone keeps its audio again. */
  resume(): Promise<void>;
}

export interface Engine {
  /**
   * Opens the database, then reads where the phone stands (the Phone permission, Bluetooth access and status,
   * notification access), before the UI shows anything that depends on it, and follows the phone's calls if the user
   * has call detection on.
   */
  start(): Promise<void>;
  getState(): EngineState;
  subscribe(listener: () => void): () => void;
  /** The Transcript of a Conversation, Segment by Segment in order: empty until it is transcribed. */
  readTranscript(conversationId: number): Promise<readonly Segment[]>;
  readonly commands: EngineCommands;
}

export function createEngine(ports: EnginePorts): Engine {
  const store = createStore<EngineState>({
    device: initialDeviceState,
    retrieval: null,
    lostAudio: null,
    notificationAccess: 'unknown',
    callAccess: 'unknown',
    conversations: [],
    settings: initialSettings,
    transcription: initialTranscription,
    paused: false,
    micNotTurnedDown: false,
  });
  const notificationAccess = slice(store, 'notificationAccess');
  const callAccess = slice(store, 'callAccess');
  const settings = createSettings(ports, slice(store, 'settings'));
  const silenceDuration = () => store.get().settings.silenceDurationMs;
  // The Conversations go by the Audio timeline's time, which holds while audio from before Capture's has not come back.
  const time = createTimelineTime(ports);
  const conversations = createConversations(
    { ...ports, clock: time, timers: time },
    slice(store, 'conversations'),
    silenceDuration,
  );
  const heldAudio = createHeldAudio(ports);
  const openDecoder = shareDecoder(ports.opusDecoder);
  const pause = createPause(ports, slice(store, 'paused'), slice(store, 'micNotTurnedDown'));
  const capture = createCapture(ports, openDecoder, conversations, time, heldAudio, silenceDuration, pause);
  const callDetection = createCallDetection(ports, async (boundary) => audioTimeline.callBoundary(boundary));
  const retrievedAudio = createRetrievedAudio(ports, openDecoder, conversations, silenceDuration, callDetection, pause);
  const audioTimeline = createAudioTimeline(ports, {
    time,
    heldAudio,
    conversations,
    capture,
    openDecoder,
    retrievedAudio,
    callDetection,
    pause,
  });
  const lostAudio = createLostAudio(ports, slice(store, 'lostAudio'));
  const retrieval = createRetrieval(ports, slice(store, 'retrieval'), {
    retrievedAudio,
    lostAudio,
    settled: audioTimeline.retrievalSettled,
  });
  const device = createDeviceController(ports, slice(store, 'device'), (connection) => {
    pause.connected(connection);
    const stopButton = followDeviceButton(ports, connection, pause, closeConversation);
    const stopCapture = capture.start(connection, audioTimeline.connected());
    const stopRetrieval = retrieval.start(connection);
    return () => {
      stopRetrieval();
      audioTimeline.disconnected();
      stopCapture();
      stopButton();
      pause.disconnected(connection);
    };
  });
  const transcription = createTranscription(ports, slice(store, 'transcription'), slice(store, 'conversations'));
  watchBatteryLevel(ports, slice(store, 'device'));
  keepCaptureRunning(ports, store, pause);

  async function closeConversation() {
    capture.restartSpeech();
    audioTimeline.restartSpeech();
    await conversations.closeConversation();
  }

  async function checkNotificationAccess() {
    const access = await ports.notifications.checkAccess();
    notificationAccess.update(() => access);
  }

  async function checkCallAccess() {
    const access = await ports.callEvents.checkAccess();
    callAccess.update(() => access);
  }

  /** Follows the phone's calls if the user has call detection on, and still allows the Phone permission. */
  async function followCalls() {
    await checkCallAccess();
    if (!store.get().settings.callDetection) {
      await callDetection.stop();
    } else if (store.get().callAccess === 'granted') {
      callDetection.start();
    } else {
      // The user took the permission back in the phone's settings: detection stays off until they turn it on again.
      await settings.setCallDetection(false);
      await callDetection.stop();
    }
  }

  return {
    async start() {
      await migrate(ports.database);
      // First, why the app's process ended before, as Android tells it: should a later step of the start fail, the log
      // still says it, and it opens the log of this process.
      await logAppExits(ports).catch((error: unknown) => {
        ports.logger.write({ level: 'warn', event: 'app.exitsLogFailed', details: { reason: reasonOf(error) } });
      });
      // Then what Android reported of the Device's presence while the app was not running, such as the Device coming
      // back in range, for which it may have started the app. Capture goes on without it, should Android not report it.
      await followDevicePresence(ports).catch((error: unknown) => {
        ports.logger.write({ level: 'warn', event: 'device.presenceFailed', details: { reason: reasonOf(error) } });
      });
      await settings.load();
      await conversations.load();
      await audioTimeline.load();
      await lostAudio.load();
      // Before the Device connects: it finds its microphone as the Pause wants it.
      await pause.load();
      // Capture goes on without call detection, should it fail to start.
      await followCalls().catch((error: unknown) => {
        ports.logger.write({ level: 'error', event: 'call.startFailed', details: { reason: reasonOf(error) } });
      });
      // The Device first: reconnecting to it does not wait on notifications.
      await device.start();
      await checkNotificationAccess();
      // Capture goes on without transcription, should it fail to start.
      await transcription.start().catch((error: unknown) => {
        ports.logger.write({ level: 'error', event: 'transcription.startFailed', details: { reason: reasonOf(error) } });
      });
    },
    getState: store.get,
    subscribe: store.subscribe,
    readTranscript: transcription.transcriptOf,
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
      associateDevice: device.associate,
      declineAssociation: device.declineAssociation,
      closeConversation,
      async setSilenceDuration(duration) {
        await settings.setSilenceDuration(duration);
        await conversations.silenceDurationChanged();
      },
      checkCallAccess,
      async setCallDetection(on) {
        if (on) {
          const access = await ports.callEvents.requestAccess();
          callAccess.update(() => access);
          if (access !== 'granted') return;
        }
        await settings.setCallDetection(on);
        await followCalls();
      },
      setLinToToken: transcription.setToken,
      removeLinToToken: transcription.removeToken,
      pause: () => pause.pause(),
      resume: () => pause.resume(),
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
