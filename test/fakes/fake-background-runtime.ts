import type { BackgroundRuntime, CaptureState } from '../../src/engine';
import type { FakePermission } from './fake-permission';

/** Android's foreground service as the engine sees it through the background runtime port. */
export class FakeBackgroundRuntime implements BackgroundRuntime {
  /** Whether the app runs in the background; the service ends with the app's process. */
  running = false;
  /** What the persistent notification shows; null while the user sees none. */
  notification: CaptureState | null = null;
  private readonly notificationPermission: FakePermission;

  /** `notificationPermission` is the phone's: without it, Android runs the service but shows no notification. */
  constructor(notificationPermission: FakePermission) {
    this.notificationPermission = notificationPermission;
  }

  async keepRunning(capture: CaptureState): Promise<void> {
    await Promise.resolve();
    this.running = true;
    // Android drops a notification posted without the permission, and does not bring it back once the user allows it.
    if (this.notificationPermission.granted) this.notification = capture;
  }
}
