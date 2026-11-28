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
   * Scans until the returned function is called. `onError` runs at most once, when the scan stops on its own.
   * Neither callback runs before `startScan` has returned.
   */
  startScan(onAdvertisement: (advertisement: Advertisement) => void, onError: (error: Error) => void): Unsubscribe;
  /**
   * Connects and discovers the peripheral's services; rejects when the peripheral cannot be reached.
   * `onDisconnected` runs once if the connection is lost afterwards.
   */
  connect(id: string, onDisconnected: () => void): Promise<LinkConnection>;
  /**
   * Connects to the peripheral as soon as it is in range, however long that takes: the phone's Bluetooth waits for
   * it, and the app need not run anything meanwhile. The connection rejects when Bluetooth turns off.
   * `onDisconnected` runs once if the connection is lost afterwards.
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
}
