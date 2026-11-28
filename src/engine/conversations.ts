import type { EnginePorts } from './engine';
import { reasonOf } from './errors';
import { createQueue } from './queue';
import type { Conversation, ConversationState } from './state';
import type { Store } from './store';

/** The Conversation in progress, as Conversations follows it. */
interface ConversationInProgress {
  readonly id: number;
  readonly startedAt: number;
  /** Where its latest speech ended, or null while its first speech goes on. */
  lastSpeechEnd: number | null;
  /** Cancels the close that waits for the silence to last; null while someone speaks. */
  cancelClose: (() => void) | null;
  /** Stops counting how long it has lasted. */
  stopCounting: () => void;
}

// A type rather than an interface, so that it fits the database port's row type.
type ConversationRow = {
  id: number;
  started_at: number;
  ended_at: number | null;
  state: string;
};

/** The state a row holds, which this version of the app must know. */
function stateOf(row: ConversationRow): ConversationState {
  switch (row.state) {
    case 'inProgress':
    case 'pending':
      return row.state;
    default:
      throw new Error(`Conversation ${row.id} has an unknown state: ${row.state}`);
  }
}

/**
 * Cuts the speech that Capture finds into Conversations, and keeps them in the database. A Conversation closes
 * once the silence after its last speech has lasted `silenceDuration()`. Times are milliseconds since the Unix epoch.
 */
export function createConversations(
  { database, timers, clock, logger }: EnginePorts,
  store: Store<readonly Conversation[]>,
  silenceDuration: () => number,
) {
  let current: ConversationInProgress | null = null;
  let speaking = false;
  /** How far Capture has received the audio. */
  let heardUntil = 0;
  /** Where the Conversation closed last ended; the next one starts no earlier. */
  let previousEnd = 0;
  /** Runs each change after the previous one has finished, since changes wait on the database. */
  const serially = createQueue();

  function update(id: number, change: Partial<Conversation>) {
    store.update((conversations) =>
      conversations.map((conversation) => (conversation.id === id ? { ...conversation, ...change } : conversation)),
    );
  }

  /**
   * Shows, each second, how long the Conversation in progress has lasted so far, by the clock: the Device sends no
   * audio while it hears silence. Returns the function that stops counting.
   */
  function countDuration(id: number, startedAt: number): () => void {
    let cancel = () => {};
    function count() {
      const lasted = Math.max(0, clock.now() - startedAt);
      const durationMs = lasted - (lasted % 1000);
      if (store.get().find((conversation) => conversation.id === id)?.durationMs !== durationMs) {
        update(id, { durationMs });
      }
      cancel = timers.after(1000 - (lasted % 1000), count);
    }
    count();
    return () => cancel();
  }

  async function open(speechStart: number) {
    // Speech that went on when the user closed the previous Conversation is found again a little after it began.
    const startedAt = Math.max(speechStart, previousEnd);
    const [row] = await database.all<{ id: number }>(
      'INSERT INTO conversations (started_at, state) VALUES (?, ?) RETURNING id',
      [startedAt, 'inProgress' satisfies ConversationState],
    );
    if (!row) throw new Error('The database did not return the new Conversation');
    const conversation: Conversation = { id: row.id, startedAt, durationMs: 0, state: 'inProgress' };
    store.update((conversations) => [conversation, ...conversations]);
    current = {
      id: row.id,
      startedAt,
      lastSpeechEnd: null,
      cancelClose: null,
      stopCounting: countDuration(row.id, startedAt),
    };
    logger.write({ level: 'info', event: 'conversation.started', details: { id: row.id } });
  }

  async function close(endedAt: number, reason: 'silence' | 'user') {
    if (!current) return;
    const { id, startedAt } = current;
    await database.run('UPDATE conversations SET ended_at = ?, state = ? WHERE id = ?', [
      endedAt,
      'pending' satisfies ConversationState,
      id,
    ]);
    stopWaitingForSilence(current);
    current.stopCounting();
    current = null;
    previousEnd = endedAt;
    update(id, { durationMs: endedAt - startedAt, state: 'pending' });
    logger.write({ level: 'info', event: 'conversation.closed', details: { id, reason } });
  }

  /** Where the Conversation in progress ends if it closes now: at its last speech, or here if someone is speaking. */
  function endNow(conversation: ConversationInProgress): number {
    return speaking ? heardUntil : (conversation.lastSpeechEnd ?? conversation.startedAt);
  }

  function stopWaitingForSilence(conversation: ConversationInProgress) {
    conversation.cancelClose?.();
    conversation.cancelClose = null;
  }

  /** The speech in the Conversation in progress ended at `at`: its silence starts there. */
  async function endSpeech(conversation: ConversationInProgress, at: number) {
    conversation.lastSpeechEnd = at;
    // Where the Conversation ends if the app stops before it closes.
    await database.run('UPDATE conversations SET ended_at = ? WHERE id = ?', [at, conversation.id]);
    await closeAfterSilence();
  }

  /** Closes the Conversation in progress once its silence has lasted long enough, or now if it already has. */
  async function closeAfterSilence() {
    if (!current || speaking || current.lastSpeechEnd === null) return;
    stopWaitingForSilence(current);
    const end = current.lastSpeechEnd;
    const wait = end + silenceDuration() - clock.now();
    if (wait <= 0) {
      await close(end, 'silence');
      return;
    }
    current.cancelClose = timers.after(wait, () => {
      serially(closeAfterSilence).catch((error: unknown) => {
        logger.write({ level: 'error', event: 'conversation.closeFailed', details: { reason: reasonOf(error) } });
      });
    });
  }

  return {
    /** Lists the Conversations kept, after closing the one that was in progress when the app stopped. */
    load: () =>
      serially(async () => {
        await database.run(
          'UPDATE conversations SET state = ?, ended_at = COALESCE(ended_at, started_at) WHERE state = ?',
          ['pending' satisfies ConversationState, 'inProgress' satisfies ConversationState],
        );
        const rows = await database.all<ConversationRow>(
          'SELECT id, started_at, ended_at, state FROM conversations ORDER BY started_at DESC, id DESC',
        );
        store.update(() =>
          rows.map((row) => ({
            id: row.id,
            startedAt: row.started_at,
            durationMs: (row.ended_at ?? row.started_at) - row.started_at,
            state: stateOf(row),
          })),
        );
      }),

    speechStarted: (at: number) =>
      serially(async () => {
        speaking = true;
        // The close falls behind while the phone sleeps: speech that comes after the silence has lasted is not
        // part of the Conversation that silence ended.
        const silenceStart = current?.lastSpeechEnd ?? null;
        if (silenceStart !== null && at - silenceStart >= silenceDuration()) await close(silenceStart, 'silence');
        if (!current) {
          await open(at);
          return;
        }
        stopWaitingForSilence(current);
      }),

    speechEnded: (at: number) =>
      serially(async () => {
        speaking = false;
        if (current) await endSpeech(current, at);
      }),

    /** Capture has received the audio up to `until`. */
    heard: (until: number) =>
      serially(() => {
        heardUntil = until;
      }),

    /**
     * The user closes the Conversation in progress, at its last speech, or here if someone is speaking. Capture
     * listens for speech afresh at the same time: speech that goes on opens the next Conversation.
     */
    closeConversation: () =>
      serially(async () => {
        if (current) await close(endNow(current), 'user');
        speaking = false;
      }),

    /**
     * Capture stopped with the connection. The Conversation in progress stays open (ADR 0005): speech cut off ends
     * where the audio stopped, and the silence closes the Conversation once it has lasted, unless speech resumes
     * after a reconnection.
     */
    captureEnded: () =>
      serially(async () => {
        if (!speaking) return;
        speaking = false;
        if (current) await endSpeech(current, heardUntil);
      }),

    /** The user chose another silence duration: it applies to the silence going on too. */
    silenceDurationChanged: () => serially(closeAfterSilence),
  };
}

export type Conversations = ReturnType<typeof createConversations>;
