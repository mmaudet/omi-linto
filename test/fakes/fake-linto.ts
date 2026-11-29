import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import { onTestFinished } from 'vitest';

/**
 * A Segment as LinTO gives it, in what LinTO calls a turn: its Speaker as LinTO names it, such as `spk1`, and its words
 * spread evenly from `start` to `end`, in seconds.
 */
export interface LinToSegment {
  readonly speaker: string;
  readonly text: string;
  readonly start: number;
  readonly end: number;
  readonly language?: string;
}

/** An upload as LinTO received it: its text fields, its file and the token it came with. */
export interface Upload {
  readonly token: string | null;
  readonly fields: Readonly<Record<string, string>>;
  readonly file: { readonly name: string; readonly type: string; readonly bytes: Uint8Array } | null;
}

interface LinToConversation {
  state: 'started' | 'done' | 'error';
  segments: readonly LinToSegment[];
}

const ORGANIZATION = 'org-1';
const SERVICE = 'whisper-large-v3-turbo';

/**
 * LinTO Studio's API as the spike found it (docs/linto-spike-2026-11-28.md), served over real HTTP on this machine
 * for one test: the calls of the Batch transcription, with the answers the app relies on.
 */
export class FakeLinTo {
  /** The calls received, as `GET /api/users/self/`, the dropped ones included. */
  readonly calls: string[] = [];
  readonly uploads: Upload[] = [];
  /** Whether the organization has used up its quota: uploads are refused. */
  quotaReached = false;
  private readonly tokens = new Set<string>();
  private readonly conversations = new Map<string, LinToConversation>();
  private readonly drops: { call: string | null; count: number }[] = [];
  private readonly answers: { call: string; status: number; body: unknown; count: number }[] = [];

  private constructor(readonly origin: string) {}

  static async start(): Promise<FakeLinTo> {
    let linTo: FakeLinTo | null = null;
    const server = createServer((request, response) => {
      if (linTo) void linTo.answer(request, response);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    onTestFinished(() => {
      server.closeAllConnections();
      server.close();
    });
    linTo = new FakeLinTo(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    return linTo;
  }

  /** The user creates `token` in LinTO Studio: LinTO accepts it from now on. */
  accept(token: string) {
    this.tokens.add(token);
  }

  /** The token expires, or the user revokes or regenerates it: LinTO refuses it from now on. */
  revoke(token: string) {
    this.tokens.delete(token);
  }

  /**
   * The next `count` calls get no answer: the connection breaks, as when the network fails. With `call`, as
   * `GET /api/users/self/`, only the next calls of that one.
   */
  dropNext(count: number, call: string | null = null) {
    this.drops.push({ call, count });
  }

  /**
   * The next `count` calls of `call`, as `GET /api/users/self/`, get this answer instead of the one the spike found, as
   * when LinTO changes, or something between the phone and LinTO answers for it. A string body goes as it is, as a
   * web page; anything else as JSON.
   */
  answerNext(call: string, status: number, body: unknown, count = 1) {
    this.answers.push({ call, status, body, count });
  }

  /** The LinTO conversation `id` is transcribed into these Segments; by default, the one created last. */
  finish(segments: readonly LinToSegment[], id = this.lastId()) {
    this.conversations.set(id, { state: 'done', segments });
  }

  /** LinTO's transcription of the LinTO conversation `id` fails; by default, the one created last. */
  fail(id = this.lastId()) {
    this.conversations.set(id, { state: 'error', segments: [] });
  }

  /** The user deletes the LinTO conversation `id` in LinTO Studio; by default, the one created last. */
  forget(id = this.lastId()) {
    this.conversations.delete(id);
  }

  private lastId(): string {
    const id = [...this.conversations.keys()].at(-1);
    if (!id) throw new Error('LinTO has no conversation');
    return id;
  }

  private async answer(request: IncomingMessage, response: ServerResponse) {
    const path = (request.url ?? '').replace(/^\/cm-api/, '');
    const call = `${request.method} ${path}`;
    this.calls.push(call);
    const drop = this.drops.find((candidate) => candidate.count > 0 && (candidate.call ?? call) === call);
    if (drop) {
      drop.count -= 1;
      request.socket.destroy();
      return;
    }
    const token = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1] ?? null;
    const body = await bodyOf(request);
    const answer = this.answers.find((candidate) => candidate.count > 0 && candidate.call === call);
    if (answer) {
      answer.count -= 1;
      send(response, answer.status, answer.body);
      return;
    }
    if (token === null || !this.tokens.has(token)) {
      send(response, 401, { message: 'Invalid credentials' });
      return;
    }
    const conversation = /^\/api\/conversations\/([^/]+)\/$/.exec(path)?.[1];
    if (request.method === 'GET' && path === '/api/users/self/') {
      send(response, 200, { _id: 'user-1', type: 'machine', tokenExpiresAt: '2027-11-28T09:00:00.000Z' });
    } else if (request.method === 'GET' && path === '/api/organizations/') {
      send(response, 200, [
        { _id: ORGANIZATION, name: 'Test', permissions: 63, users: [{ userId: 'user-1', role: 3, visibility: 'public' }] },
      ]);
    } else if (request.method === 'GET' && path === '/api/services') {
      send(response, 200, [
        {
          name: `linto_${SERVICE}`,
          serviceName: SERVICE,
          scope: ['cm', 'api', 'stt'],
          endpoints: [{ endpoint: `/${SERVICE}`, middlewares: ['logs'] }],
          language: '*,fr,en',
          model_type: 'whisper',
        },
      ]);
    } else if (request.method === 'POST' && path === `/api/organizations/${ORGANIZATION}/conversations/create/`) {
      await this.upload(token, request, body, response);
    } else if (request.method === 'GET' && conversation !== undefined) {
      const found = this.conversations.get(conversation);
      if (found) send(response, 200, conversationJson(conversation, found));
      else send(response, 401, { message: "User doesn't have access to the conversation" });
    } else {
      send(response, 404, { message: 'Not found' });
    }
  }

  private async upload(token: string, request: IncomingMessage, body: Buffer, response: ServerResponse) {
    if (this.quotaReached) {
      send(response, 403, { message: 'Quota exceeded', code: 'SAAS_QUOTA_EXCEEDED', capability: 'import.minutes' });
      return;
    }
    // TypeScript knows React Native's FormData throughout the project; Node's Response gives the standard one.
    const form = (await new Response(new Uint8Array(body), {
      headers: { 'content-type': request.headers['content-type'] ?? '' },
    }).formData()) as unknown as Iterable<[string, string | File]>;
    const fields: Record<string, string> = {};
    const files: File[] = [];
    for (const [name, value] of form) {
      if (typeof value === 'string') fields[name] = value;
      else files.push(value);
    }
    const [sent] = files;
    const file = sent ? { name: sent.name, type: sent.type, bytes: new Uint8Array(await sent.arrayBuffer()) } : null;
    this.uploads.push({ token, fields, file });
    const id = `conversation-${this.uploads.length}`;
    this.conversations.set(id, { state: 'started', segments: [] });
    send(response, 201, { message: 'A conversation is currently being processed', conversationId: id });
  }
}

function bodyOf(request: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });
}

function send(response: ServerResponse, status: number, body: unknown) {
  const page = typeof body === 'string';
  response.writeHead(status, { 'content-type': page ? 'text/html' : 'application/json' });
  response.end(page ? body : JSON.stringify(body));
}

/** A LinTO conversation as `GET /api/conversations/<id>/` gives it, each Segment in a turn. */
function conversationJson(id: string, { state, segments }: LinToConversation) {
  const speakers = [...new Set(segments.map((segment) => segment.speaker))];
  return {
    _id: id,
    locale: '*',
    jobs: { transcription: { job_id: `job-${id}`, state, endpoint: SERVICE, steps: {} } },
    speakers: speakers.map((name) => ({ speaker_id: `id-${name}`, speaker_name: name, defined: false })),
    text: segments.map((segment, index) => {
      const words = segment.text.split(' ');
      const step = (segment.end - segment.start) / words.length;
      return {
        turn_id: `turn-${index}`,
        speaker_id: `id-${segment.speaker}`,
        language: segment.language ?? 'en',
        segment: segment.text,
        raw_segment: segment.text.toLowerCase(),
        words: words.map((word, at) => ({
          wid: `word-${index}-${at}`,
          word,
          stime: segment.start + at * step,
          etime: segment.start + (at + 1) * step,
          confidence: 0.9,
        })),
      };
    }),
  };
}
