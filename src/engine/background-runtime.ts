/**
 * Whether Capture can go on: the Device is connected, or the phone waits for it to come back; or the user has Paused,
 * and the phone keeps nothing, though it could not turn the Device's microphone down in the last case.
 */
export type CaptureState = 'connected' | 'disconnected' | 'paused' | 'pausedMicNotTurnedDown';

/**
 * The background runtime port: keeps the app running while it is closed and the screen is off, with a persistent
 * notification that shows the Capture state, and a button to Pause or resume.
 */
export interface BackgroundRuntime {
  /** Starts running in the background if the app does not yet, and shows this Capture state. */
  keepRunning(capture: CaptureState): Promise<void>;
  /** Calls `pressed` each time the user presses the notification's button to Pause or resume; the returned function stops. */
  onPauseButton(pressed: () => void): () => void;
}
