import type { SilenceDuration } from './settings';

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
 * Whether the phone lets the app do something that needs the user's permission. `unknown` until the engine has
 * checked; `blocked` once the system no longer asks the user, who must then allow it in the phone's settings.
 */
export type Access = 'unknown' | 'granted' | 'notGranted' | 'blocked';

/** Whether the phone lets the app use Bluetooth. */
export type BluetoothAccess = Access;

/** Whether the phone lets the app show notifications. */
export type NotificationAccess = Access;

/** Whether the phone lets the app read the call state, which Android calls the Phone permission. */
export type CallAccess = Access;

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

/** Where a Conversation stands: still going on, or closed and waiting for its transcription. */
export type ConversationState = 'inProgress' | 'pending';

export interface Conversation {
  readonly id: number;
  /** When it started, in milliseconds since the Unix epoch: when its speech started, or for a Call when its call did. */
  readonly startedAt: number;
  /** From its start to its end. While it is in progress: how long it has lasted so far, in whole seconds. */
  readonly durationMs: number;
  readonly state: ConversationState;
  /** Where the UI finds its audio, to play it: null while it is in progress, or if its audio could not be kept. */
  readonly audioUri: string | null;
  /** Whether it is a Call: it then covers a phone call, from the call's start to its end. */
  readonly call: boolean;
}

export interface Settings {
  readonly silenceDurationMs: SilenceDuration;
  /** Whether each phone call closes the Conversation in progress and becomes a Call of its own. */
  readonly callDetection: boolean;
}

/**
 * Where the Retrieval of the connected Device's Offline recordings stands: waiting while the Device says it is not
 * ready to send them, how much of them the phone has received, in whole percents, or caught up once it has them all.
 * Null while no Device is connected, until it says what it keeps or that it is not ready, or if its firmware is too old
 * to retrieve from.
 */
export type RetrievalState =
  | { readonly status: 'notReady' }
  | { readonly status: 'retrieving'; readonly percent: number }
  | { readonly status: 'caughtUp' }
  | null;

export interface EngineState {
  readonly device: DeviceState;
  readonly retrieval: RetrievalState;
  readonly notificationAccess: NotificationAccess;
  readonly callAccess: CallAccess;
  /** Newest first. */
  readonly conversations: readonly Conversation[];
  readonly settings: Settings;
}
