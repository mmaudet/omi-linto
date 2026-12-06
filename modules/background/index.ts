import { NativeModule, requireNativeModule } from 'expo';

/** What a notification says, and the name of its channel, all in the user's language. */
export interface NotificationContent {
  readonly channelName: string;
  readonly title: string;
  readonly text: string;
}

/** What the persistent notification says, with the label of its button to Pause or resume. */
export interface CaptureContent extends NotificationContent {
  readonly button: string;
}

/** An end of the app's process as Android recorded it, in its ApplicationExitInfo. */
export interface RecordedExit {
  /** When, in milliseconds since the Unix epoch. */
  readonly at: number;
  /** The REASON_ code of ApplicationExitInfo. */
  readonly reason: number;
  readonly status: number;
  readonly importance: number;
  readonly pssKb: number;
  readonly rssKb: number;
  readonly description: string | null;
}

/** A change of the presence of a Device associated with the app, as Android reported it. */
export interface DevicePresenceReport {
  /** When Android reported it, in milliseconds since the Unix epoch. */
  readonly at: number;
  readonly change: 'appeared' | 'disappeared' | 'connected' | 'disconnected';
  /** Why the service could not start Capture for the Device in range; absent when it started it, or had no need to. */
  readonly captureNotStarted?: string;
}

/** How Android's association dialog ended. */
export type DeviceAssociationOutcome = 'associated' | 'refused' | 'notFound' | 'cancelled';

// A type rather than an interface, so that it fits the index signature of the native module's events map.
type BackgroundEvents = {
  onTimer(event: { id: number }): void;
  onPauseButton(): void;
  onDevicePresence(): void;
};

declare class OmiLintoBackground extends NativeModule<BackgroundEvents> {
  keepRunning(content: CaptureContent): void;
  showNotice(content: NotificationContent): void;
  notificationsEnabled(): boolean;
  schedule(id: number, delayMs: number): void;
  cancel(id: number): void;
  recordedExits(): Promise<RecordedExit[]>;
  observeDevicePresence(): Promise<void>;
  takeDevicePresence(): DevicePresenceReport[];
  deviceAssociationAvailable(): boolean;
  isDeviceAssociated(address: string): Promise<boolean>;
  associateDevice(address: string): Promise<DeviceAssociationOutcome>;
}

const native = requireNativeModule<OmiLintoBackground>('OmiLintoBackground');

/**
 * Starts the foreground service that keeps Capture going while the app is closed, or updates its notification. The
 * service keeps `content` and shows it again when Android starts it again after ending the app's process.
 */
export function keepRunning(content: CaptureContent): void {
  native.keepRunning(content);
}

/** Calls `listener` each time the user presses the notification's button; the returned function stops listening. */
export function onPauseButton(listener: () => void): () => void {
  const subscription = native.addListener('onPauseButton', () => listener());
  return () => subscription.remove();
}

/** Shows a notice about the Device; the next one replaces it. */
export function showNotice(content: NotificationContent): void {
  native.showNotice(content);
}

/** Whether the user lets the app show notifications. */
export function notificationsEnabled(): boolean {
  return native.notificationsEnabled();
}

/** Runs the timer `id` after `delayMs`, even with the screen off: the phone stays awake while a timer is pending. */
export function scheduleTimer(id: number, delayMs: number): void {
  native.schedule(id, delayMs);
}

export function cancelTimer(id: number): void {
  native.cancel(id);
}

/** Calls `listener` with the id of each timer that runs; the returned function stops listening. */
export function onTimer(listener: (id: number) => void): () => void {
  const subscription = native.addListener('onTimer', ({ id }) => listener(id));
  return () => subscription.remove();
}

/** The ends of the app's process that Android recorded, the most recent first. */
export function recordedExits(): Promise<RecordedExit[]> {
  return native.recordedExits();
}

/**
 * Asks Android to report the presence of the Devices associated with the app, from Android 16; does nothing before,
 * nor without an association. Android goes on reporting it after the app's process ends, and starts the process for it.
 */
export function observeDevicePresence(): Promise<void> {
  return native.observeDevicePresence();
}

/**
 * Calls `listener` with each change of a Device's presence that Android reports, those it reported while the app's
 * JavaScript did not run first; the returned function stops listening. Each report goes to one listener only.
 */
export function onDevicePresence(listener: (report: DevicePresenceReport) => void): () => void {
  function takeReports() {
    for (const report of native.takeDevicePresence()) listener(report);
  }
  const subscription = native.addListener('onDevicePresence', takeReports);
  takeReports();
  return () => subscription.remove();
}

/** Whether Android can associate a Device with the app and report its presence: from Android 16. */
export function deviceAssociationAvailable(): boolean {
  return native.deviceAssociationAvailable();
}

/** Whether the Device with this Bluetooth address is associated with the app. */
export function isDeviceAssociated(address: string): Promise<boolean> {
  return native.isDeviceAssociated(address);
}

/**
 * Shows Android's dialog over the app's screen: it looks for the Device with this Bluetooth address among those that
 * advertise, for 20 s, or on Android 16.0 until the user closes it, and asks the user to associate it with the app.
 * Resolves once the dialog has ended;
 * rejects when Android could not show it, as without a screen, or could not make the association.
 */
export function associateDevice(address: string): Promise<DeviceAssociationOutcome> {
  return native.associateDevice(address);
}
