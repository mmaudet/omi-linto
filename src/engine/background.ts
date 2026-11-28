import type { CaptureState } from './background-runtime';
import type { EnginePorts } from './engine';
import { reasonOf } from './errors';
import type { EngineState } from './state';
import type { Store } from './store';

/**
 * Keeps the app running in the background once the user has a Device, so that Capture goes on while the app is
 * closed and the screen is off, and keeps the persistent notification in step with the Device connection.
 */
export function keepCaptureRunning({ background, logger }: EnginePorts, store: Store<EngineState>): void {
  let shown: CaptureState | null = null;
  let notificationAccess = store.get().notificationAccess;
  store.subscribe(() => {
    const { device, notificationAccess: access } = store.get();
    // Android shows nothing of a notification posted before the user allowed notifications, even once they do.
    if (access === 'granted' && (notificationAccess === 'notGranted' || notificationAccess === 'blocked')) shown = null;
    notificationAccess = access;
    // Android runs the app in the background for a Bluetooth device only once the app may connect to one.
    if (!device.paired || device.bluetoothAccess !== 'granted') return;
    const capture: CaptureState = device.connection === 'connected' ? 'connected' : 'disconnected';
    if (capture === shown) return;
    shown = capture;
    background.keepRunning(capture).catch((error: unknown) => {
      logger.write({ level: 'warn', event: 'background.keepRunningFailed', details: { reason: reasonOf(error) } });
    });
  });
}
