import type { KeepAwake } from '../../src/engine';
import type { MemoryLogger } from './memory-logger';

/**
 * The phone's CPU as the engine keeps it awake through the keep-awake port. Tests read what the engine did while it
 * kept the CPU awake through the events it logged meanwhile.
 */
export class FakeKeepAwake implements KeepAwake {
  /** The events that the engine logged in each span of time it kept the CPU awake, in order. */
  readonly spans: string[][] = [];
  private acquisitions = 0;
  private spanStart = 0;
  private readonly logs: MemoryLogger;

  constructor(logs: MemoryLogger) {
    this.logs = logs;
  }

  /** Whether the engine keeps the CPU awake now. */
  get awake(): boolean {
    return this.acquisitions > 0;
  }

  acquire(): () => void {
    if (this.acquisitions === 0) this.spanStart = this.logs.entries.length;
    this.acquisitions += 1;
    let acquired = true;
    return () => {
      if (!acquired) return;
      acquired = false;
      this.acquisitions -= 1;
      if (this.acquisitions === 0) this.spans.push(this.logs.entries.slice(this.spanStart).map((entry) => entry.event));
    };
  }
}
