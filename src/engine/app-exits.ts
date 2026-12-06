/** An end of the app's process that Android recorded: when, why, and how the app stood then. */
export interface AppExit {
  /** When the process ended, in milliseconds since the Unix epoch. */
  readonly at: number;
  /** Android's code for why it ended (the REASON_ constants of ApplicationExitInfo). */
  readonly reason: number;
  /** The signal that ended the process, such as 9 for SIGKILL, or its exit status. */
  readonly status: number;
  /** How much Android cared for the process then (RunningAppProcessInfo's importance): 125 for a foreground service. */
  readonly importance: number;
  /** Its memory then, in kilobytes: proportional set size, and resident set size. */
  readonly pssKb: number;
  readonly rssKb: number;
  /** Android's own description, which is often missing. */
  readonly description: string | null;
}

/** The app exits port: the ends of the app's process that Android keeps a record of. */
export interface AppExits {
  recorded(): Promise<readonly AppExit[]>;
}
