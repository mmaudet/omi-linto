/**
 * The files port: the app's private storage. A file's name is its path in that storage, such as `audio/12.m4a`;
 * writing a file creates its directory.
 */
export interface Files {
  /** Adds bytes at the end of the file, and creates the file if it does not exist. */
  append(name: string, bytes: Uint8Array): Promise<void>;
  /** Writes the whole file, in place of the one that exists. */
  write(name: string, bytes: Uint8Array): Promise<void>;
  /** The file's bytes, or null if it does not exist. */
  read(name: string): Promise<Uint8Array | null>;
  exists(name: string): Promise<boolean>;
  /** Deletes the file, if it exists. */
  delete(name: string): Promise<void>;
  /** Where the UI finds the file, to play it. */
  uri(name: string): string;
}
