/** A change of the presence of the Device associated with the app, as Android reported it. */
export interface PresenceReport {
  /** When Android reported it, in milliseconds since the Unix epoch. */
  readonly at: number;
  /**
   * What changed: Android found the Device nearby, or lost it, by scanning for it; or a Bluetooth connection to the
   * Device opened, or closed, whichever app opened it.
   */
  readonly change: 'appeared' | 'disappeared' | 'connected' | 'disconnected';
  /**
   * Why the app could not start Capture when Android reported the Device in range while the app did not run; absent
   * when it started Capture, or had no need to.
   */
  readonly captureNotStarted?: string;
}

/**
 * The device presence port: Android's reports of the presence of the Device associated with the app, which it makes
 * even while the app is not running, once the app has asked it to.
 */
export interface DevicePresence {
  /** Asks Android to report the presence of the Device associated with the app; does nothing if there is none. */
  observe(): Promise<void>;
  /**
   * Calls `listener` with each report, those Android made while the app was not running first; the returned function
   * stops listening.
   */
  onReport(listener: (report: PresenceReport) => void): () => void;
}
