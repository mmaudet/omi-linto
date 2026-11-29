import type { CallEvent } from './call-events';
import type { Unsubscribe } from './device-link';
import type { EnginePorts } from './engine';
import { reasonOf } from './errors';
import { createQueue } from './queue';

// A type rather than an interface, so that it fits the database port's row type.
type PhoneCallRow = { started_at: number; ended_at: number | null };

/**
 * Call detection: follows the phone's calls while the user has it on, and hands each call's start and end to
 * `boundary`, which splits the Audio timeline there. The times of the phone calls are kept until no audio retrieved
 * later can fall in them, so that the cut of that audio splits it at the same times. Nothing else of a call is kept.
 */
export function createCallDetection(
  { callEvents, database, clock, logger }: EnginePorts,
  boundary: (event: CallEvent) => Promise<void>,
) {
  let stopWatching: Unsubscribe | null = null;
  /** Whether the app follows a phone call going on. */
  let inCall = false;
  /** Follows each event once the previous one is done, since each waits on the database. */
  const serially = createQueue();

  async function follow(event: CallEvent) {
    if (event.inCall) {
      if (inCall) return;
      // A call that went on when the app stopped keeps its start.
      const [open] = await database.all<PhoneCallRow>(
        'SELECT started_at, ended_at FROM phone_calls WHERE ended_at IS NULL',
      );
      if (!open) await database.run('INSERT INTO phone_calls (started_at) VALUES (?)', [event.at]);
    } else {
      // A call that went on when the app stopped may have ended since: it ends when the app learns it.
      await database.run('UPDATE phone_calls SET ended_at = ? WHERE ended_at IS NULL', [event.at]);
      if (!inCall) return;
    }
    inCall = event.inCall;
    logger.write({ level: 'info', event: inCall ? 'call.started' : 'call.ended' });
    await boundary(event);
  }

  function logFailure(event: string, error: unknown) {
    logger.write({ level: 'error', event, details: { reason: reasonOf(error) } });
  }

  return {
    /** Starts following the phone's calls, once the user allows the Phone permission. */
    start() {
      if (stopWatching) return;
      try {
        stopWatching = callEvents.watch((event) => {
          serially(() => follow(event)).catch((error: unknown) => {
            logFailure('call.followFailed', error);
          });
        });
      } catch (error) {
        logFailure('call.watchFailed', error);
      }
    },

    /** Stops following the phone's calls: a call going on ends for the app now. */
    stop(): Promise<void> {
      stopWatching?.();
      stopWatching = null;
      return serially(() => follow({ inCall: false, at: clock.now() }));
    },

    /** The starts and ends of the phone calls kept, in the order of their times. */
    async boundaries(): Promise<CallEvent[]> {
      const rows = await database.all<PhoneCallRow>('SELECT started_at, ended_at FROM phone_calls ORDER BY started_at');
      const boundaries: CallEvent[] = [];
      for (const row of rows) {
        boundaries.push({ inCall: true, at: row.started_at });
        if (row.ended_at !== null) boundaries.push({ inCall: false, at: row.ended_at });
      }
      return boundaries.sort((a, b) => a.at - b.at);
    },

    /** Forgets the phone calls that ended before `time`, when no audio retrieved later can fall in them any more. */
    async forgetBefore(time: number): Promise<void> {
      await database.run('DELETE FROM phone_calls WHERE ended_at < ?', [time]);
    },
  };
}

export type CallDetection = ReturnType<typeof createCallDetection>;
