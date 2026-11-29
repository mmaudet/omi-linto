import type { Unsubscribe } from './device-link';
import type { CallAccess } from './state';

/** Whether a phone call goes on from `at` on, in milliseconds since the Unix epoch: nothing else of the call. */
export interface CallEvent {
  readonly inCall: boolean;
  readonly at: number;
}

/**
 * The call events port: when the phone's calls start and end, and nothing else about them, neither number nor
 * contact. Android tells it once the user allows the Phone permission (READ_PHONE_STATE); the app never asks for the
 * call log.
 */
export interface CallEvents {
  /** Whether the app may read the call state. Android only tells whether its permission is granted. */
  checkAccess(): Promise<Exclude<CallAccess, 'unknown'>>;
  /** Asks the user with the system's dialog; once the system has stopped asking, it answers alone. */
  requestAccess(): Promise<Exclude<CallAccess, 'unknown'>>;
  /**
   * Tells `listener` at once whether a call is going on, then each time a call starts or ends. Needs the Phone
   * permission. The returned function stops it.
   */
  watch(listener: (event: CallEvent) => void): Unsubscribe;
}
