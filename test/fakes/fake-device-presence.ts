import type { DevicePresence, PresenceReport } from '../../src/engine';

/**
 * What Android reports of the presence of the Device associated with the app. It keeps the reports it makes while the
 * app does not listen, and hands them over when the app listens again, across the app's restarts.
 */
export class FakeDevicePresence implements DevicePresence {
  private kept: PresenceReport[] = [];
  private listener: ((report: PresenceReport) => void) | null = null;
  private observeWillFail = false;
  /** Whether the app has asked Android to report the Device's presence; Android goes on doing so across restarts. */
  observing = false;

  async observe(): Promise<void> {
    if (this.observeWillFail) {
      this.observeWillFail = false;
      throw new Error('The companion device service could not be reached');
    }
    this.observing = true;
  }

  onReport(listener: (report: PresenceReport) => void): () => void {
    for (const report of this.kept.splice(0)) listener(report);
    this.listener = listener;
    return () => {
      if (this.listener === listener) this.listener = null;
    };
  }

  /** Android reports a change of the Device's presence: to the app if it listens, or kept until it does. */
  report(report: PresenceReport): void {
    if (this.listener) this.listener(report);
    else this.kept.push(report);
  }

  /** The app's process ends: Android keeps what it reports until the app listens again. */
  appStopped(): void {
    this.listener = null;
  }

  /** The next request to observe the Device's presence fails. */
  failNextObserve(): void {
    this.observeWillFail = true;
  }
}
