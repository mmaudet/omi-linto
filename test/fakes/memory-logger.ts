import type { LogEntry, Logger } from '../../src/engine';

/** Keeps log entries in memory, so tests can read what the app would have written to its local logs. */
export class MemoryLogger implements Logger {
  readonly entries: LogEntry[] = [];

  write(entry: LogEntry): void {
    this.entries.push(entry);
  }

  events(): string[] {
    return this.entries.map((entry) => entry.event);
  }
}
