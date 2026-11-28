import { AppState } from 'react-native';
import { BleManager } from 'react-native-ble-plx';

import { createEngine, type Engine } from '@/engine';

import { createBlePlxDeviceLink } from './ble-plx-device-link';
import { createFileLogger } from './file-logger';
import { systemTimers } from './system-timers';

let engine: Engine | null = null;

/**
 * The app's one engine, built with the phone's adapters and started; the test harness builds the same engine
 * with fakes. One instance for the app's whole life, since react-native-ble-plx allows a single BleManager.
 */
export function appEngine(): Engine {
  if (!engine) {
    const created = createEngine({
      deviceLink: createBlePlxDeviceLink(new BleManager()),
      timers: systemTimers,
      logger: createFileLogger(),
    });
    void created.start();
    // The user may allow Bluetooth in the phone's settings while the app is in the background.
    AppState.addEventListener('change', (state) => {
      if (state === 'active') void created.commands.checkBluetoothAccess();
    });
    engine = created;
  }
  return engine;
}
