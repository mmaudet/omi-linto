import type { EnginePorts } from './engine';

/**
 * The time of the Audio timeline, as a clock and timers for the Conversations: the phone's clock while the timeline
 * goes on with Capture; still while it holds; moved on by the audio that comes back while it catches up. Its timers run
 * in the order of their times. It holds from the app's start. Audio recorded earlier, which never goes on with the
 * clock, takes one of its own.
 */
export function createTimelineTime({ clock, timers }: Pick<EnginePorts, 'clock' | 'timers'>) {
  /** Where the timeline stands while it holds, and the earliest it can stand once it goes on with the clock. */
  let position = 0;
  let followsClock = false;
  let waiting: { readonly at: number; readonly callback: () => void }[] = [];
  let cancelWake: (() => void) | null = null;

  function now(): number {
    return followsClock ? Math.max(clock.now(), position) : position;
  }

  function first() {
    let next = waiting[0];
    for (const timer of waiting) if (next && timer.at < next.at) next = timer;
    return next;
  }

  /** Runs the timers due by `time`, each in turn at its own time, then stands at `time`. */
  function runUntil(time: number) {
    for (let next = first(); next && next.at <= time; next = first()) {
      const due = next;
      waiting = waiting.filter((other) => other !== due);
      position = Math.max(position, due.at);
      due.callback();
    }
    position = Math.max(position, time);
  }

  /** While the timeline goes on with the clock, wakes up when its first timer falls due. */
  function wakeForFirst() {
    cancelWake?.();
    cancelWake = null;
    const next = first();
    if (!followsClock || !next) return;
    cancelWake = timers.after(Math.max(0, next.at - clock.now()), () => {
      cancelWake = null;
      runUntil(clock.now());
      wakeForFirst();
    });
  }

  return {
    now,

    after(ms: number, callback: () => void): () => void {
      const timer = { at: now() + ms, callback };
      waiting.push(timer);
      wakeForFirst();
      return () => {
        waiting = waiting.filter((other) => other !== timer);
        wakeForFirst();
      };
    },

    /** Whether the timeline holds, until the audio before Capture's has come back. */
    get holding(): boolean {
      return !followsClock;
    },

    /** Holds the timeline where the clock stands, if it went on with it. */
    hold() {
      if (!followsClock) return;
      position = now();
      followsClock = false;
      wakeForFirst();
    },

    /** Moves the timeline on to `time`, as the audio that comes back reaches it. */
    advanceTo(time: number) {
      runUntil(time);
    },

    /** Goes on with the clock, from where the clock stands. */
    goOn() {
      followsClock = true;
      runUntil(clock.now());
      wakeForFirst();
    },
  };
}

export type TimelineTime = ReturnType<typeof createTimelineTime>;
