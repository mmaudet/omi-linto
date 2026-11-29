import type { NotificationAccess } from './state';

/** Something the app tells the user in a notification of its own, apart from the one that shows the Capture state. */
export type Notice =
  | {
      readonly kind: 'batteryLow';
      /** The Device battery level, in percent. */
      readonly level: number;
    }
  | {
      /** The Device overwrote audio, unsent, because its storage was full. */
      readonly kind: 'audioLost';
      /** About how much audio was lost. */
      readonly durationMs: number;
    };

/** The notifications port: the phone's notifications, through which the app reaches the user while it is closed. */
export interface Notifications {
  /** Whether the app may show notifications. Android only tells whether its permission is granted. */
  checkAccess(): Promise<Exclude<NotificationAccess, 'unknown'>>;
  /** Asks the user with the system's dialog; once the system has stopped asking, it answers alone. */
  requestAccess(): Promise<Exclude<NotificationAccess, 'unknown'>>;
  show(notice: Notice): Promise<void>;
}
