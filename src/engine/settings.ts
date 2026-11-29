import type { EnginePorts } from './engine';
import type { Settings } from './state';
import type { Store } from './store';

/** The silence durations the user chooses from, shortest first. */
export const SILENCE_DURATIONS = [30_000, 60_000, 120_000, 300_000, 600_000] as const;

/** How long a silence closes the Conversation in progress after, in milliseconds. */
export type SilenceDuration = (typeof SILENCE_DURATIONS)[number];

export const initialSettings: Settings = { silenceDurationMs: 120_000, callDetection: false };

/** Keeps the user's settings in the database, each under its name in Settings, as JSON. */
export function createSettings({ database }: EnginePorts, store: Store<Settings>) {
  async function save<K extends keyof Settings>(key: K, value: Settings[K]) {
    await database.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [key, JSON.stringify(value)]);
    store.update((settings) => ({ ...settings, [key]: value }));
  }

  return {
    async load() {
      const rows = await database.all<{ key: string; value: string }>('SELECT key, value FROM settings');
      const saved = new Map(rows.map((row) => [row.key, JSON.parse(row.value) as unknown]));
      const silenceDurationMs = SILENCE_DURATIONS.find((duration) => duration === saved.get('silenceDurationMs'));
      if (silenceDurationMs) store.update((settings) => ({ ...settings, silenceDurationMs }));
      if (saved.get('callDetection') === true) store.update((settings) => ({ ...settings, callDetection: true }));
    },

    setSilenceDuration: (silenceDurationMs: SilenceDuration) => save('silenceDurationMs', silenceDurationMs),

    setCallDetection: (callDetection: boolean) => save('callDetection', callDetection),
  };
}
