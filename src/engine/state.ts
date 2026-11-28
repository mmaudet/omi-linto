export interface NearbyDevice {
  readonly id: string;
  readonly name: string | null;
  readonly rssi: number;
}

/** The Device the user chose. */
export interface PairedDevice {
  readonly id: string;
  readonly name: string | null;
}

/**
 * Whether the phone lets the app use Bluetooth. `unknown` until the engine has checked; `blocked` once the
 * system no longer asks the user, who must then allow it in the phone's settings.
 */
export type BluetoothAccess = 'unknown' | 'granted' | 'notGranted' | 'blocked';

/** Whether the phone's Bluetooth is on. `unknown` until the phone has said, or while it is changing. */
export type BluetoothStatus = 'unknown' | 'on' | 'off' | 'unsupported';

export type ConnectionState = 'disconnected' | 'connecting' | 'connected';

/** The last thing that went wrong with the Device, until the user tries again. */
export type DeviceProblem = 'scanFailed' | 'noDeviceFound' | 'connectionFailed';

export interface DeviceState {
  readonly bluetoothAccess: BluetoothAccess;
  readonly bluetooth: BluetoothStatus;
  readonly scanning: boolean;
  readonly nearby: readonly NearbyDevice[];
  readonly paired: PairedDevice | null;
  readonly connection: ConnectionState;
  /** Percentage reported by the connected Device; null while it is not connected or has not said. */
  readonly batteryLevel: number | null;
  readonly problem: DeviceProblem | null;
}

export interface EngineState {
  readonly device: DeviceState;
}
