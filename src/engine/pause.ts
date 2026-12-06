import type { LinkConnection, Unsubscribe } from './device-link';
import type { EnginePorts } from './engine';
import { reasonOf } from './errors';
import { DEFAULT_MIC_GAIN, MIC_GAIN, MUTED_MIC_GAIN, SETTINGS_SERVICE } from './omi';
import { createQueue } from './queue';
import type { Store } from './store';

/** The gain to give the Device's microphone back once the user resumes is kept as JSON under this key of settings. */
const GAIN_BEFORE_KEY = 'micGainBeforePause';

/** A Pause: when it started and ended, in milliseconds since the Unix epoch; its end is null while it goes on. */
export interface PausePeriod {
  readonly start: number;
  readonly end: number | null;
  /**
   * Whether the Device was away from the phone at some time during the Pause: the user Paused while it was, it went
   * away, or the app stopped. The Device keeps what it hears only while no phone receives it, so the Offline recordings
   * hold audio of a Pause only if it was away.
   */
  readonly away: boolean;
}

/** Whether audio from `start` to `end` falls in one of the Pauses, in part at least. */
export function inPause(pauses: readonly PausePeriod[], start: number, end: number): boolean {
  return pauses.some((pause) => start < (pause.end ?? Infinity) && end > pause.start);
}

/** Whether one of the Pauses falls between audio that ends at `end` and audio that starts at `next`. */
export function pauseBetween(pauses: readonly PausePeriod[], end: number, next: number): boolean {
  return next > end && inPause(pauses, end, next);
}

/**
 * Pause: the phone keeps nothing of what the Device hears. The Device's firmware has no mute: the engine turns its
 * microphone down to the level the firmware calls mute, which lowers it by only 25 to 30 dB (measured for #12), and
 * neither Capture nor the Retrieval keeps the audio that still comes.
 * The Pauses are kept, with the gain the microphone had before, through the app's restarts.
 */
export function createPause(
  { database, clock, logger }: EnginePorts,
  store: Store<boolean>,
  notTurnedDown: Store<boolean>,
) {
  /** The connected Device, if any. */
  let device: LinkConnection | null = null;
  /**
   * The Pauses kept, in the order they started, as the database keeps them: those who cut audio read them as each
   * Pause begins, not as it reaches the database.
   */
  let kept: readonly PausePeriod[] = [];
  /** The gain the Device's microphone had before the Pause, which it gets back once the user resumes. */
  let gainBefore: number | null = null;
  /** Those to tell as each Pause begins. */
  const followers = new Set<() => void>();

  async function keepGainBefore(gain: number | null) {
    gainBefore = gain;
    if (gain === null) await database.run('DELETE FROM settings WHERE key = ?', [GAIN_BEFORE_KEY]);
    else {
      await database.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [
        GAIN_BEFORE_KEY,
        JSON.stringify(gain),
      ]);
    }
  }

  /** Runs `attempt`, and once more if it fails, as Android's reads and writes sometimes do with a GATT error. */
  async function twice(attempt: () => Promise<void>) {
    try {
      await attempt();
    } catch {
      await attempt();
    }
  }

  async function turnDown(connection: LinkConnection) {
    try {
      await twice(async () => {
        const [gain] = await connection.read(SETTINGS_SERVICE, MIC_GAIN);
        // A gain of 0 is the Pause's own; a Device already at 0 before it gets the firmware's default back.
        if (gain !== undefined && gain !== MUTED_MIC_GAIN) await keepGainBefore(gain);
        else if (gainBefore === null) await keepGainBefore(DEFAULT_MIC_GAIN);
        await connection.write(SETTINGS_SERVICE, MIC_GAIN, Uint8Array.of(MUTED_MIC_GAIN));
      });
      notTurnedDown.update(() => false);
    } catch (error) {
      notTurnedDown.update(() => store.get());
      logger.write({ level: 'warn', event: 'pause.turnDownFailed', details: { reason: reasonOf(error) } });
    }
  }

  async function turnBackUp(connection: LinkConnection, gain: number) {
    try {
      await twice(() => connection.write(SETTINGS_SERVICE, MIC_GAIN, Uint8Array.of(gain)));
      await keepGainBefore(null);
    } catch (error) {
      logger.write({ level: 'warn', event: 'pause.turnBackUpFailed', details: { reason: reasonOf(error) } });
    }
  }

  /** Notes that the Device is away from the phone during the Pause going on. */
  async function deviceAway() {
    kept = kept.map((period) => (period.end === null ? { ...period, away: true } : period));
    await database.run('UPDATE pauses SET away = 1 WHERE ended_at IS NULL');
  }

  /** Runs the changes to the Device's microphone one after the other, each as the Pause stands when it runs. */
  const serially = createQueue();

  /**
   * Sets the microphone of the Device connected over `connection` as the Pause wants it: turned down if the user has
   * Paused, or back to its gain if they have resumed since it was turned down.
   */
  function setMicrophone(connection: LinkConnection): Promise<void> {
    return serially(async () => {
      if (store.get()) await turnDown(connection);
      else if (gainBefore !== null) await turnBackUp(connection, gainBefore);
    });
  }

  return {
    get paused(): boolean {
      return store.get();
    },

    /** Whether the phone could not turn the Device's microphone down during the Pause going on. */
    get micNotTurnedDown(): boolean {
      return notTurnedDown.get();
    },

    /** The Pauses kept, in the order they started, the one going on included. */
    periods(): readonly PausePeriod[] {
      return kept;
    },

    /** Forgets the Pauses that ended before `time`: the Device has given the phone all it recorded until then. */
    async forgetBefore(time: number) {
      kept = kept.filter((period) => period.end === null || period.end >= time);
      await database.run('DELETE FROM pauses WHERE ended_at < ?', [time]);
    },

    /** Reads the Pauses kept, whether the user had Paused when the app stopped, and the gain to give back then. */
    async load() {
      const rows = await database.all<{ started_at: number; ended_at: number | null; away: number }>(
        'SELECT started_at, ended_at, away FROM pauses ORDER BY started_at',
      );
      kept = rows.map((row) => ({ start: row.started_at, end: row.ended_at, away: row.away !== 0 }));
      const [gain] = await database.all<{ value: string }>('SELECT value FROM settings WHERE key = ?', [
        GAIN_BEFORE_KEY,
      ]);
      gainBefore = gain ? (JSON.parse(gain.value) as number) : null;
      const paused = kept.some((period) => period.end === null);
      // The app stopped during the Pause: the Device kept what it heard until the phone came back.
      if (paused) await deviceAway();
      store.update(() => paused);
    },

    /**
     * The Device connected over `connection`: its microphone is turned down if the user has Paused, as something else
     * may have turned it up since; or gets its gain back, if the user resumed while it was away.
     */
    connected(connection: LinkConnection) {
      device = connection;
      void setMicrophone(connection);
    },

    /** The Device connected over `connection` disconnected: during a Pause, it keeps what it hears from then on. */
    disconnected(connection: LinkConnection) {
      if (device !== connection) return;
      device = null;
      if (!store.get()) return;
      deviceAway().catch((error: unknown) => {
        logger.write({ level: 'error', event: 'pause.failed', details: { reason: reasonOf(error) } });
      });
    },

    /** Calls `begun` as each Pause begins, before the Device's microphone is turned down; the returned function stops. */
    follow(begun: () => void): Unsubscribe {
      followers.add(begun);
      return () => followers.delete(begun);
    },

    pause,
    resume,

    /** Pauses, or resumes if the user has Paused. Resolves to whether the user has Paused then. */
    async toggle(): Promise<boolean> {
      if (store.get()) await resume();
      else await pause();
      return store.get();
    },
  };

  async function pause() {
    if (store.get()) return;
    const period = { start: clock.now(), end: null, away: device === null };
    kept = [...kept, period];
    store.update(() => true);
    for (const begun of followers) begun();
    await database.run('INSERT INTO pauses (started_at, away) VALUES (?, ?)', [period.start, period.away ? 1 : 0]);
    if (device) await setMicrophone(device);
  }

  async function resume() {
    if (!store.get()) return;
    const end = clock.now();
    kept = kept.map((period) => (period.end === null ? { ...period, end } : period));
    store.update(() => false);
    notTurnedDown.update(() => false);
    await database.run('UPDATE pauses SET ended_at = ? WHERE ended_at IS NULL', [end]);
    if (device) await setMicrophone(device);
  }
}

export type Pause = ReturnType<typeof createPause>;
