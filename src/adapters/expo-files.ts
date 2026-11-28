import { File, Paths } from 'expo-file-system';

import type { Files } from '@/engine';

/** The app's files on the phone, in its private documents directory, which Android removes with the app. */
export function createExpoFiles(): Files {
  function fileOf(name: string): File {
    return new File(Paths.document, ...name.split('/'));
  }

  /** The file, in a directory that exists: writing creates a missing file, not its directory. */
  function writable(name: string): File {
    const file = fileOf(name);
    file.parentDirectory.create({ intermediates: true, idempotent: true });
    return file;
  }

  return {
    async append(name, bytes) {
      await writable(name).write(bytes, { append: true });
    },
    async write(name, bytes) {
      await writable(name).write(bytes);
    },
    async read(name) {
      const file = fileOf(name);
      return file.exists ? file.bytes() : null;
    },
    async exists(name) {
      return fileOf(name).exists;
    },
    async delete(name) {
      const file = fileOf(name);
      if (file.exists) file.delete();
    },
    uri(name) {
      return fileOf(name).uri;
    },
  };
}
