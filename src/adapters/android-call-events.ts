import { PermissionsAndroid } from 'react-native';

import type { CallEvents } from '@/engine';

import { watchCalls } from '../../modules/calls';
import { requestPermission } from './android-permissions';

const PHONE_PERMISSION = PermissionsAndroid.PERMISSIONS.READ_PHONE_STATE;

/**
 * The phone's calls on Android, through the app's calls module (modules/calls), with the Phone permission. Android
 * tells only whether a call goes on: the app never asks for the call log.
 */
export const androidCallEvents: CallEvents = {
  async checkAccess() {
    return (await PermissionsAndroid.check(PHONE_PERMISSION)) ? 'granted' : 'notGranted';
  },

  requestAccess: () => requestPermission(PHONE_PERMISSION),

  watch: watchCalls,
};
