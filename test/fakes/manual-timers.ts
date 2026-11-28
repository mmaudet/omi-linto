import type { Clock, Timers } from '../../src/engine';

interface Pending {
  readonly at: number;
  readonly callback: () => void;
}

/** A clock and timers that only move when a test advances them. */
export class ManualTimers implements Timers, Clock {
  private time: number;
  private pending: Pending[] = [];
  private asleep = false;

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

  /** The phone goes to sleep: time goes on, but no timer runs until the phone wakes up. */
  sleep(): void {
    this.asleep = true;
  }

  /** The phone wakes up, and runs late, in order, the timers that fell due while it slept. */
  wake(): void {
    this.asleep = false;
    this.advance(0);
  }

  /** Moves time forward, running each timer that falls due, in order, unless the phone sleeps. */
  advance(ms: number): void {
    const target = this.time + ms;
    while (!this.asleep) {
      const next = this.pending.filter((timer) => timer.at <= target).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      this.pending = this.pending.filter((timer) => timer !== next);
      // A timer that fell due while the phone slept runs late: time does not go back for it.
      this.time = Math.max(this.time, next.at);
      next.callback();
    }
    this.time = target;
  }
}
