import type { EnginePorts } from './engine';

/**
 * The time of the Audio timeline, as a clock and timers for the Conversations: the phone's clock while the timeline
 * goes on with Capture; still while it holds; moved on by the audio that comes back while it catches up. While Capture
 * has yet to take live audio that came, the timeline waits for it where the audio taken ends, so that a silence lasts
 * as long as it did in the audio when Capture runs behind. Its timers run in the order of their times. It holds from
 * the app's start. Audio recorded earlier, which never goes on with the clock, takes one of its own.
 */
export function createTimelineTime({ clock, timers }: Pick<EnginePorts, 'clock' | 'timers'>) {
  /** Where the timeline stands while it holds or waits for Capture, and the earliest it can stand otherwise. */
  let position = 0;
  let followsClock = false;
  /** Whether Capture has yet to take live audio that came, while the timeline goes on with Capture. */
  let waitingForCapture = false;
  let waiting: { readonly at: number; readonly callback: () => void }[] = [];
  /** The phone's timer that wakes the timeline up when its first timer falls due, and when that is. */
  let wake: { readonly at: number; readonly cancel: () => void } | null = null;

  function now(): number {
    return followsClock && !waitingForCapture ? Math.max(clock.now(), position) : position;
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

  /**
   * While the timeline goes on with the clock, wakes up when its first timer falls due. The phone's timer stays set
   * while that timer is still the first: Capture, whose audio comes many times a second, has the timeline wait for it
   * each time.
   */
  function wakeForFirst() {
    const next = followsClock ? first() : undefined;
    if (wake && wake.at === next?.at) return;
    wake?.cancel();
    wake = null;
    if (!next || waitingForCapture) return;
    const { at } = next;
    const cancel = timers.after(Math.max(0, at - clock.now()), () => {
      wake = null;
      // While the timeline waits for Capture, the audio that Capture takes moves it on.
      if (waitingForCapture) return;
      runUntil(clock.now());
      wakeForFirst();
    });
    wake = { at, cancel };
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

    /** Holds the timeline where it stands, if it went on with Capture. */
    hold() {
      if (!followsClock) return;
      position = now();
      followsClock = false;
      waitingForCapture = false;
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

    /**
     * Capture has taken the live audio up to `time`, and more of it has come: the timeline stands there, rather than go
     * on with the clock, until Capture has taken all of it.
     */
    waitForCapture(time: number) {
      if (!followsClock) return;
      waitingForCapture = true;
      runUntil(time);
      wakeForFirst();
    },

    /** Capture has taken all the live audio that came: the timeline goes on with the clock again. */
    captureCaughtUp() {
      if (!waitingForCapture) return;
      waitingForCapture = false;
      runUntil(clock.now());
      wakeForFirst();
    },
  };
}

export type TimelineTime = ReturnType<typeof createTimelineTime>;
