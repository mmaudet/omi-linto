import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

import { onTestFinished } from 'vitest';

import type { Files } from '../../src/engine';

/** The files port on Node: a directory of its own for each test, removed when the test ends. */
export class NodeFiles implements Files {
  readonly directory = mkdtempSync(join(tmpdir(), 'omi-linto-'));
  private full = false;

  constructor() {
    onTestFinished(() => rmSync(this.directory, { recursive: true, force: true }));
  }

  async append(name: string, bytes: Uint8Array) {
    appendFileSync(this.writable(name), bytes);
  }

  async write(name: string, bytes: Uint8Array) {
    writeFileSync(this.writable(name), bytes);
  }

  async read(name: string) {
    const path = this.pathOf(name);
    return existsSync(path) ? new Uint8Array(readFileSync(path)) : null;
  }

  async exists(name: string) {
    return existsSync(this.pathOf(name));
  }

  async delete(name: string) {
    rmSync(this.pathOf(name), { force: true });
  }

  uri(name: string) {
    return pathToFileURL(this.pathOf(name)).href;
  }

  /** The names of the files kept, in order. */
  list(): string[] {
    return readdirSync(this.directory, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => relative(this.directory, join(entry.parentPath, entry.name)).split(sep).join('/'))
      .sort();
  }

  /** The phone's storage fills up: from now on, writing a file fails. */
  fillUp() {
    this.full = true;
  }

  private pathOf(name: string) {
    return join(this.directory, ...name.split('/'));
  }

  private writable(name: string) {
    if (this.full) throw new Error('No space left on the device');
    const path = this.pathOf(name);
    mkdirSync(dirname(path), { recursive: true });
    return path;
  }
}
