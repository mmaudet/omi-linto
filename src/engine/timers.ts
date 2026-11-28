/** The timers port, so that tests control time. */
export interface Timers {
  /** Runs `callback` once after `ms` milliseconds; the returned function cancels it. */
  after(ms: number, callback: () => void): () => void;
}
