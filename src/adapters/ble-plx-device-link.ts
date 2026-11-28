import { PermissionsAndroid } from 'react-native';
import { BleManager, ScanMode, State, type Device } from 'react-native-ble-plx';

import type { Advertisement, BluetoothStatus, DeviceLink, LinkConnection } from '@/engine';

import { decodeBase64 } from './base64';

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
        .startDeviceScan(null, { scanMode: ScanMode.LowLatency }, (error, device) => {
          if (error) fail(error);
          else if (device && scanning) onAdvertisement(toAdvertisement(device));
        })
        .catch(fail);
      return stop;
    },

    async connect(id, onDisconnected) {
      // Listens before connecting, so that no disconnection goes unheard; the closure changes the phase.
      const attempt: { phase: 'connecting' | 'connected' | 'closed' } = { phase: 'connecting' };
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
      try {
        await manager.connectToDevice(id, { requestMTU: MTU, timeout: CONNECT_TIMEOUT_MS });
        await manager.discoverAllServicesAndCharacteristicsForDevice(id);
        if (attempt.phase === 'closed') throw new Error('The Device disconnected while connecting');
      } catch (error) {
        close();
        // The Device accepts one connection at a time: never leave a half-open one behind.
        await manager.cancelDeviceConnection(id).catch(() => undefined);
        throw toError(error);
      }
      attempt.phase = 'connected';
      return linkConnection(manager, id);
    },
  };
}

function linkConnection(manager: BleManager, id: string): LinkConnection {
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
