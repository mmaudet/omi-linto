/** The clock port, so that tests control the time. */
export interface Clock {
  /** Milliseconds since the Unix epoch. */
  now(): number;
}
