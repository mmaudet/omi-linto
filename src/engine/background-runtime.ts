/** Whether Capture can go on: the Device is connected, or the phone waits for it to come back. */
export type CaptureState = 'connected' | 'disconnected';

/**
 * The background runtime port: keeps the app running while it is closed and the screen is off, with a persistent
 * notification that shows the Capture state.
 */
export interface BackgroundRuntime {
  /** Starts running in the background if the app does not yet, and shows this Capture state. */
  keepRunning(capture: CaptureState): Promise<void>;
}
