import type { Connectivity } from '../../src/engine';

/** Whether the phone reaches the internet, online unless the test takes the network away. */
export class FakeConnectivity implements Connectivity {
  private reachable = true;
  private listeners = new Set<(online: boolean) => void>();

  async online() {
    return this.reachable;
  }

  subscribe(listener: (online: boolean) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** The phone loses the network, as in airplane mode. */
  goOffline() {
    this.change(false);
  }

  goOnline() {
    this.change(true);
  }

  /** The app stops: its listeners go with it. */
  appStopped() {
    this.listeners.clear();
  }

  private change(online: boolean) {
    if (online === this.reachable) return;
    this.reachable = online;
    for (const listener of [...this.listeners]) listener(online);
  }
}
