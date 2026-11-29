import { deleteItemAsync, getItemAsync, setItemAsync } from 'expo-secure-store';

import type { SecureStorage } from '@/engine';

/**
 * Secure storage on the phone: expo-secure-store, which encrypts each value with a key of Android's Keystore. The
 * app's backup rules leave its values out of the phone's backups (plugins/backup-rules.js).
 */
export const expoSecureStorage: SecureStorage = {
  get: (key) => getItemAsync(key),
  set: (key, value) => setItemAsync(key, value),
  delete: (key) => deleteItemAsync(key),
};
