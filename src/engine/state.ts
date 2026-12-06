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

/**
 * Where the association of the paired Device with the app stands, which lets Android start the app again when the
 * Device comes back in range, from Android 16: not offered (before Android 16, while no Device is paired, or until the
 * engine has read it), offered to the user, being made in Android's dialog, made, or declined by the user for good.
 */
export type AssociationState = 'notOffered' | 'offered' | 'associating' | 'associated' | 'declined';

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
  readonly association: AssociationState;
}

/**
 * Where a Conversation stands: still going on, closed and waiting for its transcription, transcribed, or failed, when
 * LinTO could not transcribe its audio.
 */
export type ConversationState = 'inProgress' | 'pending' | 'transcribed' | 'failed';

/** A continuous stretch of a Transcript spoken by one Speaker, with its times from the start of its Conversation. */
export interface Segment {
  /** The Speaker, numbered from 1 in the order the Speakers first speak in the Conversation. */
  readonly speaker: number;
  readonly startMs: number;
  readonly endMs: number;
  readonly text: string;
  /** The language LinTO detected, such as `en`, or null if it did not say. */
  readonly language: string | null;
}

/** Where the user's LinTO token stands: none entered, kept, or refused by LinTO since it was entered. */
export type LinToTokenState = 'none' | 'kept' | 'refused';

export interface TranscriptionState {
  readonly token: LinToTokenState;
  /** Whether LinTO refused audio for the organization's quota: no more audio goes until the user enters a token. */
  readonly quotaReached: boolean;
}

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
  /**
   * Whether its times are estimates: some of its audio is from Offline recordings that the Device dated by a clock
   * that was not set, or wrong in a way the phone could not correct.
   */
  readonly approximateDate: boolean;
}

/** Audio that the Device overwrote, unsent, because its storage was full, as the phone last learnt of it. */
export interface LostAudio {
  /** About how much audio was lost. */
  readonly durationMs: number;
  /** When the phone learnt of it, in milliseconds since the Unix epoch. */
  readonly learntAt: number;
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
  /** The last loss of audio the phone learnt of, or null if it never learnt of one. */
  readonly lostAudio: LostAudio | null;
  readonly notificationAccess: NotificationAccess;
  readonly callAccess: CallAccess;
  /** Newest first. */
  readonly conversations: readonly Conversation[];
  readonly settings: Settings;
  readonly transcription: TranscriptionState;
  /** Whether the user has Paused: the phone keeps nothing of what the Device hears. */
  readonly paused: boolean;
  /**
   * Whether the phone could not turn the Device's microphone down during the Pause going on, as it tried at the
   * Pause's start or at the Device's last connection. The phone keeps nothing all the same.
   */
  readonly micNotTurnedDown: boolean;
}
