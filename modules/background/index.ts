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

// A type rather than an interface, so that it fits the index signature of the native module's events map.
type BackgroundEvents = {
  onTimer(event: { id: number }): void;
  onPauseButton(): void;
};

declare class OmiLintoBackground extends NativeModule<BackgroundEvents> {
  keepRunning(content: CaptureContent): void;
  showNotice(content: NotificationContent): void;
  notificationsEnabled(): boolean;
  schedule(id: number, delayMs: number): void;
  cancel(id: number): void;
  recordedExits(): Promise<RecordedExit[]>;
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
