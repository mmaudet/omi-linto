import { PermissionsAndroid } from 'react-native';
import { BleManager, ScanMode, State, type Device } from 'react-native-ble-plx';

import type {
  Advertisement,
  BluetoothStatus,
  DeviceLink,
  LinkConnection,
  PendingConnection,
  Unsubscribe,
} from '@/engine';

import { decodeBase64, encodeBase64 } from './base64';

/** Android 12 and later grant Bluetooth through these two permissions, shown to the user as "Nearby devices". */
const PERMISSIONS = [PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN, PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT];

/** Omi's own app asks for the largest MTU; audio will need it, so every connection asks from the start. */
const MTU = 512;
const CONNECT_TIMEOUT_MS = 15_000;

/**
 * The Device link on Android, over react-native-ble-plx (ADR 0001). It only moves bytes: what they mean is the
 * engine's business. The app creates one BleManager for its whole life, as react-native-ble-plx requires.
 */
export function createBlePlxDeviceLink(manager: BleManager): DeviceLink {
  return {
    async checkAccess() {
      const granted = await Promise.all(PERMISSIONS.map((permission) => PermissionsAndroid.check(permission)));
      return granted.every(Boolean) ? 'granted' : 'notGranted';
    },

    async requestAccess() {
      const results = Object.values(await PermissionsAndroid.requestMultiple(PERMISSIONS));
      if (results.length > 0 && results.every((result) => result === PermissionsAndroid.RESULTS.GRANTED)) {
        return 'granted';
      }
      return results.includes(PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) ? 'blocked' : 'notGranted';
    },

    watchStatus(onChange) {
      const subscription = manager.onStateChange((state) => onChange(toStatus(state)), true);
      return () => subscription.remove();
    },

    startScan(onAdvertisement, onError) {
      return scan(manager, null, ScanMode.LowLatency, onAdvertisement, onError);
    },

    scanForService(service, onAdvertisement, onError) {
      // Android keeps a scan with a filter going with the screen off, and past its time limit for scans, where a scan
      // without one only gets the results of other apps' scans. Low power listens about a tenth of the time.
      return scan(manager, [service], ScanMode.LowPower, onAdvertisement, onError);
    },

    connect(id, onDisconnected) {
      return open(manager, id, onDisconnected, { timeout: CONNECT_TIMEOUT_MS }).connection;
    },

    connectWhenInRange(id, onDisconnected) {
      // Android's autoConnect (BluetoothDevice.connectGatt): the Bluetooth stack watches for the peripheral without a
      // time limit, in its own process, and connects as soon as it advertises.
      return open(manager, id, onDisconnected, { autoConnect: true });
    },
  };
}

/**
 * Scans until the returned function is called, for the peripherals that advertise one of `services`, or for all of
 * them when it is null. react-native-ble-plx runs one scan at a time, and the engine never asks for two.
 */
function scan(
  manager: BleManager,
  services: string[] | null,
  scanMode: ScanMode,
  onAdvertisement: (advertisement: Advertisement) => void,
  onError: (error: Error) => void,
): Unsubscribe {
  let scanning = true;
  const fail = (error: unknown) => {
    if (!scanning) return;
    stop();
    onError(toError(error));
  };
  const stop = () => {
    if (!scanning) return;
    scanning = false;
    manager.stopDeviceScan().catch(() => undefined);
  };
  manager
    .startDeviceScan(services, { scanMode }, (error, device) => {
      if (error) fail(error);
      else if (device && scanning) onAdvertisement(toAdvertisement(device));
    })
    .catch(fail);
  return stop;
}

/** Connects and discovers the peripheral's services, without a time limit unless `options.timeout` sets one. */
function open(
  manager: BleManager,
  id: string,
  onDisconnected: () => void,
  options: { autoConnect?: boolean; timeout?: number },
): PendingConnection {
  // Listens before connecting, so that no disconnection goes unheard; the closures change the phase.
  const attempt: { phase: 'connecting' | 'connected' | 'closed'; cancelled: boolean } = {
    phase: 'connecting',
    cancelled: false,
  };
  const disconnection = manager.onDeviceDisconnected(id, () => {
    const wasConnected = attempt.phase === 'connected';
    close();
    if (wasConnected) onDisconnected();
  });
  const close = () => {
    if (attempt.phase === 'closed') return;
    attempt.phase = 'closed';
    disconnection.remove();
  };
  const cancel = () => {
    if (attempt.cancelled) return;
    attempt.cancelled = true;
    close();
    // Ends the wait, or the connection made meanwhile; the closed phase keeps onDisconnected from running.
    manager.cancelDeviceConnection(id).catch(() => undefined);
  };
  const connection = (async () => {
    try {
      await manager.connectToDevice(id, { requestMTU: MTU, ...options });
      await manager.discoverAllServicesAndCharacteristicsForDevice(id);
      if (attempt.phase === 'closed') throw new Error('The Device disconnected while connecting');
    } catch (error) {
      close();
      // The Device accepts one connection at a time: never leave a half-open one behind. A cancel has already ended
      // it, and ending it again here could end the connection the engine opened since to the same Device.
      if (!attempt.cancelled) await manager.cancelDeviceConnection(id).catch(() => undefined);
      throw toError(error);
    }
    attempt.phase = 'connected';
    return linkConnection(manager, id, cancel);
  })();
  return { connection, cancel };
}

/** The connection made to the peripheral with this id; its `close` runs `cancel`, which cancels the attempt that made it. */
function linkConnection(manager: BleManager, id: string, cancel: () => void): LinkConnection {
  return {
    async read(service, characteristic) {
      const { value } = await manager.readCharacteristicForDevice(id, service, characteristic);
      return decodeBase64(value ?? '');
    },

    subscribe(service, characteristic, onValue) {
      const subscription = manager.monitorCharacteristicForDevice(id, service, characteristic, (error, result) => {
        // Errors end the subscription, as on a disconnection, which the engine hears about separately.
        if (!error && result?.value) onValue(decodeBase64(result.value));
      });
      return () => subscription.remove();
    },

    async write(service, characteristic, value) {
      await manager.writeCharacteristicWithResponseForDevice(id, service, characteristic, encodeBase64(value));
    },

    close: cancel,
  };
}

function toAdvertisement(device: Device): Advertisement {
  return {
    id: device.id,
    name: device.name ?? device.localName,
    rssi: device.rssi ?? -127,
    serviceUuids: (device.serviceUUIDs ?? []).map((uuid) => uuid.toLowerCase()),
  };
}

function toStatus(state: State): BluetoothStatus {
  switch (state) {
    case State.PoweredOn:
      return 'on';
    case State.PoweredOff:
      return 'off';
    case State.Unsupported:
      return 'unsupported';
    default:
      return 'unknown';
  }
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
