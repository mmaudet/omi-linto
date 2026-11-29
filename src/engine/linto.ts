import type { EnginePorts } from './engine';
import type { FormField, HttpResponse } from './http';
import type { Segment } from './state';

/** LinTO Studio's API, with the calls and answers that docs/linto-spike-2026-11-28.md found. */
const LINTO_API = 'https://studio.linto.ai/cm-api/api';

/** How long LinTO has to answer, the upload aside, before the app gives up on the answer. */
const ANSWER_TIMEOUT_MS = 30_000;

/** What checking a LinTO token found: LinTO accepts it, refuses it, did not answer, or answered something else. */
export type TokenCheck = 'accepted' | 'refused' | 'unreachable' | 'failed';

/** LinTO answered 401: the token does not work, or gives no access to what was asked. */
export class LinToRefused extends Error {}

/** LinTO refused the call for the organization's quota or plan. */
export class LinToQuotaReached extends Error {}

/** LinTO answered, but not as expected: with another error status, or with a body the app cannot read (no status). */
export class LinToUnexpected extends Error {
  constructor(
    message: string,
    readonly status: number | null = null,
  ) {
    super(message);
  }
}

/** LinTO refused a Conversation's audio for good: sending it again would get the same answer, for an API call each time. */
export class LinToRejectedAudio extends Error {}

/** Where the audio goes: the token's organization, and LinTO's transcription service. */
export interface Destination {
  readonly organization: string;
  readonly serviceName: string;
  readonly endpoint: string;
  readonly modelType: string;
}

/** Where the transcription of a LinTO conversation stands, with its Segments once done. */
export type TranscriptionResult =
  | { readonly state: 'running' }
  | { readonly state: 'done'; readonly segments: readonly Segment[] }
  | { readonly state: 'failed' };

/** The audio of a Conversation to send: its file, by its name in the files port, and the LinTO conversation's name. */
export interface AudioToSend {
  readonly file: string;
  readonly name: string;
  /** How long the upload may take before the app gives up on it. */
  readonly timeoutMs: number;
}

/**
 * The calls to LinTO Studio, each with the user's LinTO token. Rejects with LinToRefused, LinToQuotaReached or
 * LinToUnexpected when LinTO answers with an error, and with the HTTP port's error when no answer comes.
 */
export function createLinTo({ http, timers }: Pick<EnginePorts, 'http' | 'timers'>) {
  async function call(
    token: string,
    method: 'GET' | 'POST',
    path: string,
    { form, timeoutMs = ANSWER_TIMEOUT_MS }: { form?: readonly FormField[]; timeoutMs?: number } = {},
  ): Promise<unknown> {
    const controller = new AbortController();
    const cancel = timers.after(timeoutMs, () => controller.abort());
    let answer: HttpResponse;
    try {
      answer = await http.send({
        method,
        url: LINTO_API + path,
        headers: { Authorization: `Bearer ${token}` },
        form,
        signal: controller.signal,
      });
    } finally {
      cancel();
    }
    const body = parse(answer.body);
    if (answer.status === 401) throw new LinToRefused('LinTO answered 401');
    // LinTO's quota errors are known by their code, not by their status (question 11 of the spike).
    if (isRecord(body) && (body.code === 'SAAS_QUOTA_EXCEEDED' || body.code === 'SAAS_FEATURE_LOCKED')) {
      throw new LinToQuotaReached(`LinTO answered ${body.code} for ${String(body.capability)}`);
    }
    if (answer.status < 200 || answer.status > 299) {
      throw new LinToUnexpected(`LinTO answered ${answer.status}`, answer.status);
    }
    return body;
  }

  return {
    /** Whether LinTO accepts `token`: it then tells which user the token is. Not metered. */
    async checkToken(token: string): Promise<TokenCheck> {
      try {
        const user = await call(token, 'GET', '/users/self/');
        return isRecord(user) && isString(user._id) ? 'accepted' : 'failed';
      } catch (error) {
        if (error instanceof LinToRefused) return 'refused';
        if (error instanceof LinToUnexpected || error instanceof LinToQuotaReached) return 'failed';
        return 'unreachable';
      }
    },

    /**
     * The first organization LinTO lists for the token, and its transcription service: the one whose scope has `stt`.
     * Not metered.
     */
    async destination(token: string): Promise<Destination> {
      const organization = recordsOf(await call(token, 'GET', '/organizations/'))
        .map((candidate) => candidate._id)
        .find(isString);
      if (!organization) throw new LinToUnexpected('LinTO lists no organization for the token');
      const service = recordsOf(await call(token, 'GET', '/services')).find(
        (candidate) => Array.isArray(candidate.scope) && candidate.scope.includes('stt'),
      );
      if (!service || !isString(service.serviceName)) throw new LinToUnexpected('LinTO lists no transcription service');
      const endpoint = recordsOf(service.endpoints)[0]?.endpoint;
      return {
        organization,
        serviceName: service.serviceName,
        // The upload names the endpoint without its leading slash, as LinTO's quickstart does.
        endpoint: isString(endpoint) ? endpoint.replace(/^\//, '') : service.serviceName,
        modelType: isString(service.model_type) ? service.model_type : 'whisper',
      };
    },

    /**
     * Sends a Conversation's audio for its Batch transcription, with Speakers separated, the language automatic, and
     * no access for the organization's other members: the LinTO conversation's id. One API call, and the audio's
     * duration counts against the organization's quota at once. Rejects with LinToRejectedAudio when LinTO answers
     * that a new try would fail the same.
     */
    async send(token: string, destination: Destination, audio: AudioToSend): Promise<string> {
      const transcriptionConfig = {
        language: '*',
        punctuationConfig: { enablePunctuation: false, serviceName: null },
        diarizationConfig: { enableDiarization: true, numberOfSpeaker: null, maxNumberOfSpeaker: 100, serviceName: 'auto' },
        enableNormalization: true,
        modelType: destination.modelType,
        vadConfig: { enableVAD: true, methodName: 'WebRTC', minDuration: 30 },
      };
      let answer: unknown;
      try {
        answer = await call(
          token,
          'POST',
          `/organizations/${encodeURIComponent(destination.organization)}/conversations/create/`,
          {
            form: [
              { name: 'file', file: audio.file, fileName: audio.file.split('/').pop() ?? audio.file, type: 'audio/mp4' },
              { name: 'name', value: audio.name },
              { name: 'serviceName', value: destination.serviceName },
              { name: 'endpoint', value: destination.endpoint },
              { name: 'lang', value: '*' },
              { name: 'transcriptionConfig', value: JSON.stringify(transcriptionConfig) },
              { name: 'segmentCharSize', value: '2000' },
              { name: 'membersRight', value: '0' },
            ],
            timeoutMs: audio.timeoutMs,
          },
        );
      } catch (error) {
        if (error instanceof LinToUnexpected && refusedForGood(error.status)) throw new LinToRejectedAudio(error.message);
        throw error;
      }
      const id = isRecord(answer) ? answer.conversationId : undefined;
      if (!isString(id)) throw new LinToUnexpected('LinTO did not say which conversation it created');
      return id;
    },

    /** Where the transcription of the LinTO conversation `id` stands, with its Segments once done. Not metered. */
    async result(token: string, id: string): Promise<TranscriptionResult> {
      const conversation = await call(token, 'GET', `/conversations/${encodeURIComponent(id)}/`);
      if (!isRecord(conversation)) throw new LinToUnexpected('LinTO sent a conversation the app cannot read');
      const jobs = isRecord(conversation.jobs) ? conversation.jobs : {};
      const state = isRecord(jobs.transcription) ? jobs.transcription.state : undefined;
      if (state === 'error') return { state: 'failed' };
      if (state !== 'done') return { state: 'running' };
      // An empty list is a Transcript without speech; no list at all is an answer the app cannot read.
      if (!Array.isArray(conversation.text)) throw new LinToUnexpected('LinTO sent a Transcript the app cannot read');
      return { state: 'done', segments: segmentsOf(conversation.text) };
    },
  };
}

/** A 4xx other than 401, 408 and 429, and other than the quota's, says that the same request would fail again. */
function refusedForGood(status: number | null): boolean {
  return status !== null && status >= 400 && status < 500 && status !== 408 && status !== 429;
}

/**
 * Each turn of the LinTO conversation, as LinTO calls them, as a Segment: its Speaker, numbered from 1 in the order
 * the Speakers first speak, its text, and its first and last words' times, since turns have none of their own.
 */
function segmentsOf(turns: unknown[]): Segment[] {
  const speakers = new Map<unknown, number>();
  const segments: Segment[] = [];
  for (const turn of turns.filter(isRecord)) {
    const words = recordsOf(turn.words);
    const startMs = msOf(words[0]?.stime) ?? segments.at(-1)?.endMs ?? 0;
    if (!speakers.has(turn.speaker_id)) speakers.set(turn.speaker_id, speakers.size + 1);
    segments.push({
      speaker: speakers.get(turn.speaker_id) ?? speakers.size,
      startMs,
      endMs: msOf(words.at(-1)?.etime) ?? startMs,
      text: isString(turn.segment) ? turn.segment : '',
      language: isString(turn.language) ? turn.language : null,
    });
  }
  return segments;
}

function parse(body: string): unknown {
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

function recordsOf(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

/** LinTO's times are in seconds. */
function msOf(seconds: unknown): number | null {
  return typeof seconds === 'number' && Number.isFinite(seconds) ? Math.round(seconds * 1000) : null;
}
