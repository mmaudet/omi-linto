import { PermissionsAndroid } from 'react-native';

type Permission = Parameters<typeof PermissionsAndroid.request>[0];

/**
 * Shows Android's dialog for the permission, and returns where the app then stands with it: once the user has refused
 * it twice, Android no longer shows the dialog, and only the phone's settings can allow it.
 */
export async function requestPermission(permission: Permission): Promise<'granted' | 'notGranted' | 'blocked'> {
  const result = await PermissionsAndroid.request(permission);
  if (result === PermissionsAndroid.RESULTS.GRANTED) return 'granted';
  return result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN ? 'blocked' : 'notGranted';
}
