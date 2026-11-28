import type { Clock, Timers } from '../../src/engine';

interface Pending {
  readonly at: number;
  readonly callback: () => void;
}

/** A clock and timers that only move when a test advances them. */
export class ManualTimers implements Timers, Clock {
  private time: number;
  private pending: Pending[] = [];

  /** Starts on a fixed date, so that tests read the same times on every run. */
  constructor(start = Date.UTC(2026, 10, 28, 9, 0, 0)) {
    this.time = start;
  }

  now(): number {
    return this.time;
  }

  after(ms: number, callback: () => void): () => void {
    const timer: Pending = { at: this.time + ms, callback };
    this.pending.push(timer);
    return () => {
      this.pending = this.pending.filter((other) => other !== timer);
    };
  }

  /** Moves time forward, running each timer that falls due, in order. */
  advance(ms: number): void {
    const target = this.time + ms;
    for (;;) {
      const next = this.pending.filter((timer) => timer.at <= target).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      this.pending = this.pending.filter((timer) => timer !== next);
      this.time = next.at;
      next.callback();
    }
    this.time = target;
  }
}
