import type { Notice, Notifications } from '../../src/engine';
import { FakePermission, type FakeAccess } from './fake-permission';

/** The phone's notifications as the engine sees them through the notifications port. */
export class FakeNotifications implements Notifications {
  /** Android's notification permission (POST_NOTIFICATIONS). */
  readonly permission: FakePermission;
  /** What the user saw, oldest first. */
  readonly shown: Notice[] = [];

  constructor(access: FakeAccess) {
    this.permission = new FakePermission(access);
  }

  checkAccess(): Promise<'granted' | 'notGranted'> {
    return this.permission.check();
  }

  requestAccess(): Promise<'granted' | 'notGranted' | 'blocked'> {
    return this.permission.request();
  }

  /** Android drops, without a word, the notifications of an app the user does not allow to show any. */
  async show(notice: Notice): Promise<void> {
    await Promise.resolve();
    if (this.permission.granted) this.shown.push(notice);
  }
}
