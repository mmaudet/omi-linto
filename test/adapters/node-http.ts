import type { Http, HttpRequest, HttpResponse } from '../../src/engine';
import type { NodeFiles } from './node-files';
import type { PendingWork } from './pending-work';

/** Where the engine calls LinTO, as src/engine/linto.ts says; in the tests, the calls never reach LinTO itself. */
const LINTO_ORIGIN = 'https://studio.linto.ai';

/**
 * The HTTP port on Node: real HTTP through Node's fetch, with the files of a form read from the test's files. Calls to
 * LinTO go to the fake LinTO server at `linToOrigin`; without one, every call fails, as without network.
 */
export class NodeHttp implements Http {
  constructor(
    private readonly files: NodeFiles,
    private readonly work: PendingWork,
    private readonly linToOrigin: string | null,
  ) {}

  send(request: HttpRequest): Promise<HttpResponse> {
    return this.work.track(this.sendNow(request));
  }

  private async sendNow({ method, url, headers, form, signal }: HttpRequest): Promise<HttpResponse> {
    if (this.linToOrigin === null || !url.startsWith(`${LINTO_ORIGIN}/`)) throw new TypeError('Network request failed');
    let body: FormData | undefined;
    if (form) {
      body = new FormData();
      for (const field of form) {
        if ('value' in field) {
          body.append(field.name, field.value);
          continue;
        }
        const bytes = await this.files.read(field.file);
        if (!bytes) throw new Error(`No file ${field.file}`);
        body.append(field.name, new Blob([bytes], { type: field.type }), field.fileName);
      }
    }
    const response = await fetch(this.linToOrigin + url.slice(LINTO_ORIGIN.length), { method, headers, body, signal });
    return { status: response.status, body: await response.text() };
  }
}
