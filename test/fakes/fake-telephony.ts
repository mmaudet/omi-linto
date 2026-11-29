import type { CallEvent, CallEvents, Clock, Unsubscribe } from '../../src/engine';
import { FakePermission, type FakeAccess } from './fake-permission';

/**
 * The phone's calls as the engine sees them through the call events port: when each starts and ends, nothing more.
 * Events are delivered asynchronously, as Android's call state reaches JavaScript.
 */
export class FakeTelephony implements CallEvents {
  /** Android's Phone permission (READ_PHONE_STATE). */
  readonly permission: FakePermission;
  /** How many times the app showed the system's dialog for it, or asked Android to. */
  requests = 0;
  private inCall = false;
  private listeners = new Set<(event: CallEvent) => void>();
  private clock: Clock = { now: () => 0 };

  constructor(access: FakeAccess) {
    this.permission = new FakePermission(access);
  }

  /** The phone's clock, which dates each call's start and end. */
  useClock(clock: Clock): void {
    this.clock = clock;
  }

  checkAccess(): Promise<'granted' | 'notGranted'> {
    return this.permission.check();
  }

  requestAccess(): Promise<'granted' | 'notGranted' | 'blocked'> {
    this.requests += 1;
    return this.permission.request();
  }

  /** Android tells the call state at once, then each change, and refuses an app without the Phone permission. */
  watch(listener: (event: CallEvent) => void): Unsubscribe {
    if (!this.permission.granted) throw new Error('Reading the call state needs the Phone permission');
    this.listeners.add(listener);
    this.tell(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** The user answers a call, or dials one. */
  startCall(): void {
    this.inCall = true;
    for (const listener of this.listeners) this.tell(listener);
  }

  /** The call ends. */
  endCall(): void {
    this.inCall = false;
    for (const listener of this.listeners) this.tell(listener);
  }

  /** The app's process ends: Android forgets what it was told to watch. */
  appStopped(): void {
    this.listeners.clear();
  }

  /** Tells the listener the call state as it is now, once JavaScript runs again, if it still listens then. */
  private tell(listener: (event: CallEvent) => void): void {
    const event = { inCall: this.inCall, at: this.clock.now() };
    queueMicrotask(() => {
      if (this.listeners.has(listener)) listener(event);
    });
  }
}
