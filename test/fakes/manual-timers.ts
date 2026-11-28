import type { Timers } from '../../src/engine';

interface Pending {
  readonly at: number;
  readonly callback: () => void;
}

/** Timers that only move when a test advances them. */
export class ManualTimers implements Timers {
  private elapsed = 0;
  private pending: Pending[] = [];

  after(ms: number, callback: () => void): () => void {
    const timer: Pending = { at: this.elapsed + ms, callback };
    this.pending.push(timer);
    return () => {
      this.pending = this.pending.filter((other) => other !== timer);
    };
  }

  /** Moves time forward, running each timer that falls due, in order. */
  advance(ms: number): void {
    const target = this.elapsed + ms;
    for (;;) {
      const next = this.pending.filter((timer) => timer.at <= target).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      this.pending = this.pending.filter((timer) => timer !== next);
      this.elapsed = next.at;
      next.callback();
    }
    this.elapsed = target;
  }
}
