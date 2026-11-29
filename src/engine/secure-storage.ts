/**
 * The secure storage port: the platform's store for secrets, encrypted with a key that never leaves the phone, and kept
 * out of the phone's backups. Credentials live there and nowhere else (docs/adr/0002-no-backend-users-bring-their-own-services.md).
 */
export interface SecureStorage {
  /** The value kept under `key`, or null if there is none. */
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  /** Removes the value kept under `key`, if there is one. */
  delete(key: string): Promise<void>;
}
