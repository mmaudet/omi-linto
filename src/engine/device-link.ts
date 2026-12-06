import type { BluetoothAccess, BluetoothStatus } from './state';

export type Unsubscribe = () => void;

/** One advertising packet heard during a scan. UUIDs are lower-case 128-bit strings. */
export interface Advertisement {
  readonly id: string;
  readonly name: string | null;
  readonly rssi: number;
  readonly serviceUuids: readonly string[];
}

/**
 * The Device link port: Bluetooth at the level of scans, connections and characteristics.
 * The Omi protocol lives in the engine above it; each platform adapter only moves bytes.
 */
export interface DeviceLink {
  /** Whether the app may use Bluetooth. Android only tells whether its permissions are granted. */
  checkAccess(): Promise<Exclude<BluetoothAccess, 'unknown'>>;
  /** Asks the user with the system's dialog; once the system has stopped asking, it answers alone. */
  requestAccess(): Promise<Exclude<BluetoothAccess, 'unknown'>>;
  /** Calls `onChange` with the phone's Bluetooth status, then again at each change. */
  watchStatus(onChange: (status: BluetoothStatus) => void): Unsubscribe;
  /**
   * Scans for every peripheral until the returned function is called; Android pauses the scan while the screen is
   * off. `onError` runs at most once, when the scan stops on its own. Neither callback runs before `startScan` has
   * returned. The app runs one scan at a time, this one or `scanForService`.
   */
  startScan(onAdvertisement: (advertisement: Advertisement) => void, onError: (error: Error) => void): Unsubscribe;
  /**
   * Scans for the peripherals that advertise `service`, as `startScan` does, but with the screen off too, and sparing
   * the battery: it hears them later, and it can run for hours.
   */
  scanForService(
    service: string,
    onAdvertisement: (advertisement: Advertisement) => void,
    onError: (error: Error) => void,
  ): Unsubscribe;
  /**
   * Connects and discovers the peripheral's services; rejects when the peripheral cannot be reached.
   * `onDisconnected` runs once if the connection is lost afterwards.
   */
  connect(id: string, onDisconnected: () => void): Promise<LinkConnection>;
  /**
   * Connects to the peripheral as soon as it is in range, however long that takes: the phone's Bluetooth waits for
   * it, and the app need not run anything meanwhile. The connection rejects when Bluetooth turns off.
   * `onDisconnected` runs once if the connection is lost afterwards.
   * The phone must have heard the peripheral advertise since its Bluetooth last turned on: Android learns there that
   * the address is a random one, as the Device's is. Otherwise it waits under a public address, and never connects.
   */
  connectWhenInRange(id: string, onDisconnected: () => void): PendingConnection;
}

/** A connection that the phone's Bluetooth makes once the peripheral is in range. */
export interface PendingConnection {
  /** The connection, with the peripheral's services discovered. */
  readonly connection: Promise<LinkConnection>;
  /** Gives up waiting, and the connection rejects; if it has been made meanwhile, closes it without `onDisconnected`. */
  cancel(): void;
}

/** An open connection to one peripheral. Services and characteristics are named by their UUIDs. */
export interface LinkConnection {
  read(service: string, characteristic: string): Promise<Uint8Array>;
  /** Turns on notifications; `onValue` receives each new value until the returned function is called. */
  subscribe(service: string, characteristic: string, onValue: (value: Uint8Array) => void): Unsubscribe;
  /** Writes the value and waits for the peripheral to acknowledge it. */
  write(service: string, characteristic: string, value: Uint8Array): Promise<void>;
  /** Ends the connection from the phone's side; `onDisconnected` does not run. */
  close(): void;
}
