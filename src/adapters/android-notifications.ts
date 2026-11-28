import { PermissionsAndroid, Platform } from 'react-native';

import type { Notice, Notifications } from '@/engine';
import { currentStrings } from '@/ui/strings';

import { notificationsEnabled, showNotice, type NotificationContent } from '../../modules/background';

/** Android asks the user for notifications from Android 13 (API 33); before, they are on unless turned off. */
const NOTIFICATIONS_PERMISSION_API = 33;

/** The phone's notifications on Android, through the app's background module (modules/background). */
export const androidNotifications: Notifications = {
  async checkAccess() {
    return notificationsEnabled() ? 'granted' : 'notGranted';
  },

  async requestAccess() {
    if (notificationsEnabled()) return 'granted';
    // Before Android 13, notifications turned off come back on only in the phone's settings.
    if (Number(Platform.Version) < NOTIFICATIONS_PERMISSION_API) return 'blocked';
    const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
    if (result === PermissionsAndroid.RESULTS.GRANTED) return 'granted';
    return result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN ? 'blocked' : 'notGranted';
  },

  async show(notice) {
    showNotice(contentOf(notice));
  },
};

function contentOf(notice: Notice): NotificationContent {
  const { notices } = currentStrings();
  switch (notice.kind) {
    case 'batteryLow':
      return { channelName: notices.channel, ...notices.batteryLow(notice.level) };
  }
}
