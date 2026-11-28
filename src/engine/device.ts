import type { Advertisement, LinkConnection, Unsubscribe } from './device-link';
import type { EnginePorts } from './engine';
import { reasonOf } from './errors';
import { BATTERY_LEVEL, BATTERY_SERVICE, decodeBatteryLevel, isDevice } from './omi';
import type { DeviceState, NearbyDevice } from './state';
import type { Store } from './store';

export const initialDeviceState: DeviceState = {
  bluetoothAccess: 'unknown',
  bluetooth: 'unknown',
  scanning: false,
  nearby: [],
  paired: null,
  connection: 'disconnected',
  batteryLevel: null,
  problem: null,
};

/** A scan stops by itself after this long, to spare the phone's battery. */
const SCAN_DURATION_MS = 30_000;

/** Whether the user can look for a Device now: Bluetooth is allowed and on, and no Device is connected. */
export function canFindDevice(state: DeviceState): boolean {
  return (
    state.bluetoothAccess === 'granted' &&
    state.bluetooth !== 'off' &&
    state.bluetooth !== 'unsupported' &&
    state.connection === 'disconnected'
  );
}

/**
 * Finds the user's Device and keeps the Device state current. `onConnected` runs each time the Device connects;
 * the function it returns runs when the Device disconnects.
 */
export function createDeviceController(
  { deviceLink: link, timers, logger }: EnginePorts,
  store: Store<DeviceState>,
  onConnected: (connection: LinkConnection) => Unsubscribe,
) {
  let scan: { stop: Unsubscribe; cancelTimeout: () => void } | null = null;

  function set(change: Partial<DeviceState>) {
    store.update((state) => ({ ...state, ...change }));
  }

  function onAdvertisement(advertisement: Advertisement) {
    if (!isDevice(advertisement)) return;
    const found: NearbyDevice = {
      id: advertisement.id,
      name: advertisement.name,
      rssi: advertisement.rssi,
    };
    store.update((state) => ({
      ...state,
      nearby: [...state.nearby.filter((device) => device.id !== found.id), found].sort(
        (a, b) => b.rssi - a.rssi,
      ),
    }));
  }

  function stopScan() {
    if (!scan) return;
    scan.stop();
    scan.cancelTimeout();
    scan = null;
    set({ scanning: false });
  }

  function onSearchTimedOut() {
    stopScan();
    if (store.get().nearby.length === 0) set({ problem: 'noDeviceFound' });
  }

  function onScanFailed(error: Error) {
    if (!scan) return;
    logger.write({ level: 'warn', event: 'device.scanFailed', details: { reason: reasonOf(error) } });
    stopScan();
    set({ problem: 'scanFailed' });
  }

  async function checkBluetoothAccess() {
    set({ bluetoothAccess: await link.checkAccess() });
  }

  return {
    async start() {
      link.watchStatus((bluetooth) => {
        set({ bluetooth });
        if (!canFindDevice(store.get())) stopScan();
      });
      await checkBluetoothAccess();
    },

    checkBluetoothAccess,

    async requestBluetoothAccess() {
      set({ bluetoothAccess: await link.requestAccess() });
    },

    async startScan() {
      if (scan || !canFindDevice(store.get())) return;
      set({ scanning: true, nearby: [], problem: null });
      scan = {
        stop: link.startScan(onAdvertisement, onScanFailed),
        cancelTimeout: timers.after(SCAN_DURATION_MS, onSearchTimedOut),
      };
    },

    async pair(id: string) {
      if (store.get().connection !== 'disconnected') return;
      stopScan();
      const name = store.get().nearby.find((device) => device.id === id)?.name ?? null;
      // The Devices found are no longer an offer: the user has chosen, and the chosen one stops advertising.
      set({ paired: { id, name }, nearby: [], connection: 'connecting', problem: null });
      let connection: LinkConnection;
      let onDisconnected: Unsubscribe | null = null;
      try {
        connection = await link.connect(id, () => {
          logger.write({ level: 'info', event: 'device.disconnected' });
          set({ connection: 'disconnected', batteryLevel: null });
          onDisconnected?.();
        });
      } catch (error) {
        logger.write({ level: 'warn', event: 'device.connectionFailed', details: { reason: reasonOf(error) } });
        set({ connection: 'disconnected', problem: 'connectionFailed' });
        return;
      }
      logger.write({ level: 'info', event: 'device.connected' });
      set({ connection: 'connected' });
      onDisconnected = onConnected(connection);
      const showBatteryLevel = (value: Uint8Array) => set({ batteryLevel: decodeBatteryLevel(value) });
      connection.subscribe(BATTERY_SERVICE, BATTERY_LEVEL, showBatteryLevel);
      try {
        showBatteryLevel(await connection.read(BATTERY_SERVICE, BATTERY_LEVEL));
      } catch (error) {
        logger.write({ level: 'warn', event: 'device.batteryReadFailed', details: { reason: reasonOf(error) } });
      }
    },
  };
}
