import type { SecureStorage } from '../../src/engine';

/** The phone's secure storage, in memory: it outlives an engine restart when the test passes it on. */
export class FakeSecureStorage implements SecureStorage {
  readonly values = new Map<string, string>();

  async get(key: string) {
    return this.values.get(key) ?? null;
  }

  async set(key: string, value: string) {
    this.values.set(key, value);
  }

  async delete(key: string) {
    this.values.delete(key);
  }
}
