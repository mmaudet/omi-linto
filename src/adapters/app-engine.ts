import { AppState } from 'react-native';
import { BleManager } from 'react-native-ble-plx';

import { createEngine, reasonOf, type Engine } from '@/engine';

import { androidAppExits } from './android-app-exits';
import { androidCallEvents } from './android-call-events';
import { androidDeviceAssociation } from './android-device-association';
import { androidDevicePresence } from './android-device-presence';
import { androidNotifications } from './android-notifications';
import { libopusDecoder, onnxVoiceActivity } from './audio-module';
import { createBlePlxDeviceLink } from './ble-plx-device-link';
import { captureService } from './capture-service';
import { expoConnectivity } from './expo-connectivity';
import { createExpoFiles } from './expo-files';
import { expoSecureStorage } from './expo-secure-storage';
import { createExpoSqliteDatabase } from './expo-sqlite-database';
import { createFileLogger } from './file-logger';
import { systemClock } from './system-clock';
import { createTimerKeepAwake } from './timer-keep-awake';
import { createWakefulTimers } from './wakeful-timers';
import { createXhrHttp } from './xhr-http';

let engine: Engine | null = null;

/**
 * The app's one engine, built with the phone's adapters and started; the test harness builds the same engine
 * with fakes. One instance for the app's whole life, since react-native-ble-plx allows a single BleManager. The app's
 * entry starts it as the JavaScript loads, with or without a screen, and the screens show that same engine.
 */
export function appEngine(): Engine {
  if (!engine) {
    const logger = createFileLogger();
    const files = createExpoFiles();
    // One set of native timers for the engine and the keep-awake: each set numbers its timers from 1.
    const timers = createWakefulTimers();
    const created = createEngine({
      deviceLink: createBlePlxDeviceLink(new BleManager()),
      timers,
      keepAwake: createTimerKeepAwake(timers),
      clock: systemClock,
      logger,
      database: createExpoSqliteDatabase(),
      files,
      opusDecoder: libopusDecoder,
      voiceActivity: onnxVoiceActivity,
      notifications: androidNotifications,
      background: captureService,
      callEvents: androidCallEvents,
      secureStorage: expoSecureStorage,
      connectivity: expoConnectivity,
      http: createXhrHttp(files),
      appExits: androidAppExits,
      devicePresence: androidDevicePresence,
      deviceAssociation: androidDeviceAssociation,
    });
    created.start().catch((error: unknown) => {
      logger.write({ level: 'error', event: 'engine.startFailed', details: { reason: reasonOf(error) } });
    });
    // The user may allow Bluetooth, notifications or the Phone permission in the phone's settings while the app is in
    // the background.
    AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      void created.commands.checkBluetoothAccess();
      void created.commands.checkNotificationAccess();
      void created.commands.checkCallAccess();
    });
    engine = created;
  }
  return engine;
}
