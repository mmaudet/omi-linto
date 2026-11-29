import type { EnginePorts } from './engine';
import { reasonOf } from './errors';
import {
  createLinTo,
  LinToQuotaReached,
  LinToRefused,
  LinToRejectedAudio,
  type Destination,
  type TokenCheck,
} from './linto';
import type { Conversation, ConversationState, Segment, TranscriptionState } from './state';
import type { Store } from './store';

/** Where secure storage keeps the LinTO token. */
const TOKEN_KEY = 'linToToken';

/** The kind of the jobs that transcribe, in the job queue. */
const KIND = 'transcription';

/**
 * How long the app waits before it asks LinTO again whether a transcription is done; asking is not metered. Past
 * POLL_FOR_MS after the audio went, a transcription that LinTO goes on with counts as a failure, so that the app asks
 * less and less often.
 */
const POLL_MS = 10_000;
const POLL_FOR_MS = 60 * 60_000;

/** How long a job waits after a failure: RETRY_MS after the first, twice as long after each next one, a day at most. */
const RETRY_MS = 10_000;
const RETRY_MAX_MS = 24 * 60 * 60_000;

/**
 * After each of its first seven failures in a row, about twenty minutes in all, a job waits for its next try with a
 * timer. A timer keeps the phone awake until it fires, so after more, a job runs again once its wait is over and
 * something else runs the queue: a Conversation that closes, the network that comes back, a token entered, the app's
 * start, or another job's timer.
 */
const TIMED_TRIES = 7;

/**
 * How long the upload of a Conversation's audio may take, plus a quarter of the Conversation's duration: the upload
 * then goes four times faster than the Device speaks, at 150 kbit/s or so.
 */
const UPLOAD_TIMEOUT_MS = 60_000;

/** Segments written per statement, well within SQLite's limit on the parameters of one. */
const SEGMENTS_PER_STATEMENT = 100;

// Types rather than interfaces, so that they fit the database port's row type.
type JobRow = {
  id: number;
  conversation_id: number;
  linto_conversation: string | null;
  sent_at: number | null;
  attempts: number;
  run_after: number;
};
/** A job whose audio LinTO has. */
type SentJob = JobRow & { linto_conversation: string; sent_at: number };
type SegmentRow = { speaker: number; start_ms: number; end_ms: number; text: string; language: string | null };

export const initialTranscription: TranscriptionState = { token: 'none', quotaReached: false };

function isSent(job: JobRow): job is SentJob {
  return job.linto_conversation !== null && job.sent_at !== null;
}

/**
 * The Batch transcription of each closed Conversation that has audio, with the user's LinTO token, through the job
 * queue that runs the app's network work. A job waits in the database for a token and the network, sends the
 * Conversation's audio, then asks LinTO for its Transcript until it is done; after a failure, it tries again later each
 * time. The token stays in secure storage and in memory only. Capture never waits on any of it.
 */
export function createTranscription(
  ports: EnginePorts,
  transcription: Store<TranscriptionState>,
  conversations: Store<readonly Conversation[]>,
) {
  const { database, files, secureStorage, connectivity, timers, clock, logger } = ports;
  const linTo = createLinTo(ports);
  /** The token that LinTO accepted when the user entered it, or null without one. */
  let kept: string | null = null;
  let online = false;
  /** Where the audio goes with the token kept, once LinTO has said. */
  let destination: Destination | null = null;
  /** Cancels the wait for the next job to fall due; null while none waits. */
  let cancelWait: (() => void) | null = null;
  let running = false;
  let again = false;
  /** The Conversations seen closed with their audio: those that the queue has a job for, or had. */
  const known = new Set<number>();
  let seen: readonly Conversation[] = [];

  /** Runs the jobs that are due, now, or once the run going on ends. */
  function wake() {
    again = true;
    if (running) return;
    running = true;
    void (async () => {
      try {
        while (again) {
          again = false;
          await runDue();
        }
      } catch (error) {
        logger.write({ level: 'error', event: 'transcription.runFailed', details: { reason: reasonOf(error) } });
      } finally {
        running = false;
      }
    })();
  }

  function stopWaiting() {
    cancelWait?.();
    cancelWait = null;
  }

  /**
   * Gives each closed Conversation with audio its job, then runs the jobs due, one at a time, newest first, and waits
   * for the next one to fall due.
   */
  async function runDue() {
    stopWaiting();
    await database.run(
      `INSERT INTO jobs (kind, conversation_id) SELECT ?, id FROM conversations
       WHERE state = ? AND audio IS NOT NULL AND id NOT IN (SELECT conversation_id FROM jobs WHERE kind = ?)`,
      [KIND, 'pending' satisfies ConversationState, KIND],
    );
    for (;;) {
      const token = kept;
      if (token === null || !online || transcription.get().token === 'refused') return;
      // Once LinTO refused audio for the quota, only the transcriptions already sent go on.
      const quotaReached = transcription.get().quotaReached ? 1 : 0;
      const [job] = await database.all<JobRow>(
        `SELECT id, conversation_id, linto_conversation, sent_at, attempts, run_after FROM jobs
         WHERE kind = ? AND (linto_conversation IS NOT NULL OR ? = 0) AND run_after <= ?
         ORDER BY run_after, conversation_id DESC LIMIT 1`,
        [KIND, quotaReached, clock.now()],
      );
      if (job) {
        await attempt(job, token);
        continue;
      }
      const [next] = await database.all<{ run_after: number }>(
        `SELECT run_after FROM jobs WHERE kind = ? AND (linto_conversation IS NOT NULL OR ? = 0) AND attempts <= ?
         ORDER BY run_after LIMIT 1`,
        [KIND, quotaReached, TIMED_TRIES],
      );
      if (next) cancelWait = timers.after(next.run_after - clock.now(), wake);
      return;
    }
  }

  async function attempt(job: JobRow, token: string) {
    try {
      if (isSent(job)) await poll(job, token);
      else await send(job, token);
    } catch (error) {
      if (error instanceof LinToRejectedAudio) {
        // Sending it again would cost an API call each time, for the same answer.
        await finish(job, 'failed');
        logger.write({
          level: 'warn',
          event: 'transcription.audioRejected',
          details: { conversation: job.conversation_id, reason: reasonOf(error) },
        });
        return;
      }
      if (error instanceof LinToQuotaReached) transcription.update((state) => ({ ...state, quotaReached: true }));
      // LinTO also answers 401 for a LinTO conversation deleted in LinTO Studio: the token tells them apart.
      const check = error instanceof LinToRefused ? await linTo.checkToken(token) : null;
      if (check === 'refused') {
        if (kept === token) transcription.update((state) => ({ ...state, token: 'refused' }));
        logger.write({ level: 'warn', event: 'transcription.tokenRefused' });
        return;
      }
      // Only a token that works shows that LinTO no longer has the conversation; the audio then goes again.
      await tryAgainLater(job, error, check === 'accepted');
    }
  }

  /** Sends the Conversation's audio to LinTO, then waits before asking for its Transcript. */
  async function send(job: JobRow, token: string) {
    const [conversation] = await database.all<{
      started_at: number;
      ended_at: number | null;
      state: string;
      audio: string | null;
    }>('SELECT started_at, ended_at, state, audio FROM conversations WHERE id = ?', [job.conversation_id]);
    if (
      !conversation ||
      conversation.state !== ('pending' satisfies ConversationState) ||
      conversation.audio === null
    ) {
      await database.run('DELETE FROM jobs WHERE id = ?', [job.id]);
      return;
    }
    if (!(await files.exists(conversation.audio))) {
      await finish(job, 'failed');
      logger.write({ level: 'error', event: 'transcription.audioMissing', details: { conversation: job.conversation_id } });
      return;
    }
    destination ??= await linTo.destination(token);
    const durationMs = (conversation.ended_at ?? conversation.started_at) - conversation.started_at;
    const linToConversation = await linTo.send(token, destination, {
      file: conversation.audio,
      name: new Date(conversation.started_at).toISOString(),
      timeoutMs: UPLOAD_TIMEOUT_MS + durationMs / 4,
    });
    const now = clock.now();
    await database.run(
      'UPDATE jobs SET linto_conversation = ?, sent_at = ?, attempts = 0, run_after = ? WHERE id = ?',
      [linToConversation, now, now + POLL_MS, job.id],
    );
    logger.write({ level: 'info', event: 'transcription.sent', details: { conversation: job.conversation_id } });
  }

  /** Asks LinTO where the transcription stands, and keeps the Transcript once it is done. */
  async function poll(job: SentJob, token: string) {
    const result = await linTo.result(token, job.linto_conversation);
    if (result.state === 'running') {
      if (clock.now() - job.sent_at >= POLL_FOR_MS) throw new Error('LinTO is still transcribing');
      await database.run('UPDATE jobs SET attempts = 0, run_after = ? WHERE id = ?', [clock.now() + POLL_MS, job.id]);
      return;
    }
    if (result.state === 'failed') {
      // Sending the same audio again would cost as much, for the same result.
      await finish(job, 'failed');
      logger.write({ level: 'warn', event: 'transcription.failedAtLinTo', details: { conversation: job.conversation_id } });
      return;
    }
    // A Transcript kept before the app stopped, without its state, is written again whole.
    await database.run('DELETE FROM segments WHERE conversation_id = ?', [job.conversation_id]);
    for (let first = 0; first < result.segments.length; first += SEGMENTS_PER_STATEMENT) {
      const batch = result.segments.slice(first, first + SEGMENTS_PER_STATEMENT);
      await database.run(
        `INSERT INTO segments (conversation_id, position, speaker, start_ms, end_ms, text, language)
         VALUES ${batch.map(() => '(?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
        batch.flatMap((segment, index) => [
          job.conversation_id,
          first + index,
          segment.speaker,
          segment.startMs,
          segment.endMs,
          segment.text,
          segment.language,
        ]),
      );
    }
    await finish(job, 'transcribed');
    logger.write({
      level: 'info',
      event: 'transcription.done',
      details: { conversation: job.conversation_id, segments: result.segments.length },
    });
  }

  /** Ends the job, and keeps its LinTO conversation with the Conversation, if LinTO has one. */
  async function finish(job: JobRow, state: 'transcribed' | 'failed') {
    await database.run('UPDATE conversations SET state = ?, linto_conversation = ? WHERE id = ?', [
      state,
      job.linto_conversation,
      job.conversation_id,
    ]);
    await database.run('DELETE FROM jobs WHERE id = ?', [job.id]);
    conversations.update((list) =>
      list.map((conversation) => (conversation.id === job.conversation_id ? { ...conversation, state } : conversation)),
    );
  }

  async function tryAgainLater(job: JobRow, error: unknown, sendAgain: boolean) {
    const attempts = job.attempts + 1;
    const wait = Math.min(RETRY_MS * 2 ** (attempts - 1), RETRY_MAX_MS);
    await database.run(
      'UPDATE jobs SET linto_conversation = ?, sent_at = ?, attempts = ?, run_after = ? WHERE id = ?',
      [sendAgain ? null : job.linto_conversation, sendAgain ? null : job.sent_at, attempts, clock.now() + wait, job.id],
    );
    logger.write({
      level: 'warn',
      event: 'transcription.failed',
      details: {
        conversation: job.conversation_id,
        step: isSent(job) ? 'poll' : 'send',
        reason: reasonOf(error),
        retryInMs: wait,
        // Past them, the job waits for something else to run the queue.
        timed: attempts <= TIMED_TRIES,
      },
    });
  }

  /** Wakes the queue when a Conversation closes with its audio, as Capture or Retrieval closes it. */
  function followClosed() {
    conversations.subscribe(() => {
      const list = conversations.get();
      if (list === seen) return;
      seen = list;
      let closed = false;
      for (const conversation of list) {
        if (conversation.state !== 'pending' || conversation.audioUri === null || known.has(conversation.id)) continue;
        known.add(conversation.id);
        closed = true;
      }
      if (closed) wake();
    });
  }

  return {
    /** Reads the token kept and whether the phone is online, then runs the jobs due: after the Conversations load. */
    async start() {
      seen = conversations.get();
      for (const conversation of seen) if (conversation.state !== 'inProgress') known.add(conversation.id);
      followClosed();
      connectivity.subscribe((now) => {
        const was = online;
        online = now;
        if (now && !was) wake();
      });
      online = await connectivity.online();
      kept = await secureStorage.get(TOKEN_KEY);
      transcription.update(() => ({ token: kept === null ? 'none' : 'kept', quotaReached: false }));
      wake();
    },

    /**
     * Checks the token with LinTO, and keeps it in secure storage if LinTO accepts it, in place of the one kept: every
     * job then runs again at once with it, those that waited for LinTO's quota included.
     */
    async setToken(entered: string): Promise<TokenCheck> {
      const token = entered.trim();
      const check = token === '' ? 'refused' : await linTo.checkToken(token);
      logger.write({ level: 'info', event: 'transcription.tokenChecked', details: { result: check } });
      if (check !== 'accepted') return check;
      await secureStorage.set(TOKEN_KEY, token);
      kept = token;
      destination = null;
      transcription.update(() => ({ token: 'kept', quotaReached: false }));
      await database.run('UPDATE jobs SET attempts = 0, run_after = 0 WHERE kind = ?', [KIND]);
      wake();
      return check;
    },

    /** Forgets the token: the Conversations that close from now on wait as pending. */
    async removeToken() {
      await secureStorage.delete(TOKEN_KEY);
      kept = null;
      destination = null;
      stopWaiting();
      transcription.update(() => ({ token: 'none', quotaReached: false }));
      logger.write({ level: 'info', event: 'transcription.tokenRemoved' });
    },

    /** The Transcript of a Conversation, in order: none until it is transcribed. */
    async transcriptOf(conversationId: number): Promise<Segment[]> {
      const rows = await database.all<SegmentRow>(
        'SELECT speaker, start_ms, end_ms, text, language FROM segments WHERE conversation_id = ? ORDER BY position',
        [conversationId],
      );
      return rows.map((row) => ({
        speaker: row.speaker,
        startMs: row.start_ms,
        endMs: row.end_ms,
        text: row.text,
        language: row.language,
      }));
    },
  };
}
