import type { Timers } from '../../src/engine';
import type { ManualTimers } from './manual-timers';

/** The app's native timers on Android, which keep the CPU awake while one is pending, on a test's manual clock. */
export class NativeTimers implements Timers {
  /** How many timers were set: each is a call into the native module. */
  timersSet = 0;
  private pending = 0;
  private readonly timers: ManualTimers;

  constructor(timers: ManualTimers) {
    this.timers = timers;
  }

  /** Whether a timer is pending, so that Android keeps the CPU awake. */
  get cpuAwake(): boolean {
    return this.pending > 0;
  }

  after(ms: number, callback: () => void): () => void {
    this.timersSet += 1;
    this.pending += 1;
    let pending = true;
    const cancel = this.timers.after(ms, () => {
      pending = false;
      this.pending -= 1;
      callback();
    });
    return () => {
      if (!pending) return;
      pending = false;
      this.pending -= 1;
      cancel();
    };
  }
}
