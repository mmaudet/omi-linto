/** The connectivity port: whether the phone can reach the internet, and when that changes. */
export interface Connectivity {
  /** Whether the phone can reach the internet now. */
  online(): Promise<boolean>;
  /** Calls `listener` with whether the phone can reach the internet, each time that changes; returns the unsubscribe. */
  subscribe(listener: (online: boolean) => void): () => void;
}
