export type LogLevel = 'info' | 'warn' | 'error';

/** Plain values only. Never tokens, credentials, transcripts or summaries: the logs leave the phone by hand. */
export type LogDetails = Readonly<Record<string, string | number | boolean | null>>;

export interface LogEntry {
  readonly level: LogLevel;
  /** What happened, as `area.event`, such as `device.connected`. */
  readonly event: string;
  readonly details?: LogDetails;
}

/** The logging port. The app's adapter keeps the entries in local files; it adds the time itself. */
export interface Logger {
  write(entry: LogEntry): void;
}
