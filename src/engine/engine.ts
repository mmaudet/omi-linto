import { createDeviceController, initialDeviceState } from './device';
import type { DeviceLink } from './device-link';
import type { Logger } from './logger';
import type { EngineState } from './state';
import { createStore, type Store } from './store';
import type { Timers } from './timers';

export interface EnginePorts {
  readonly deviceLink: DeviceLink;
  readonly timers: Timers;
  readonly logger: Logger;
}

export interface EngineCommands {
  /** Reads Bluetooth access again, for when the user may have changed it in the phone's settings. */
  checkBluetoothAccess(): Promise<void>;
  /** Shows the system's Bluetooth permission dialog; the UI explains why first. */
  requestBluetoothAccess(): Promise<void>;
  startScan(): Promise<void>;
  /** Chooses this Device as the user's and connects to it. */
  pair(deviceId: string): Promise<void>;
}

export interface Engine {
  /** Reads where the phone stands (Bluetooth access and status) before the UI shows anything that depends on it. */
  start(): Promise<void>;
  getState(): EngineState;
  subscribe(listener: () => void): () => void;
  readonly commands: EngineCommands;
}

export function createEngine(ports: EnginePorts): Engine {
  const store = createStore<EngineState>({ device: initialDeviceState });
  const device = createDeviceController(ports, slice(store, 'device'));

  return {
    start: device.start,
    getState: store.get,
    subscribe: store.subscribe,
    commands: {
      checkBluetoothAccess: device.checkBluetoothAccess,
      requestBluetoothAccess: device.requestBluetoothAccess,
      startScan: device.startScan,
      pair: device.pair,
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
