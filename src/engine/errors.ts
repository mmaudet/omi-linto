/** What went wrong, in words, for the logs. */
export function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
