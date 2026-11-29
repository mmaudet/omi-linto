import { createConversationAudio, type AudioFrame } from './conversation-audio';
import type { EnginePorts } from './engine';
import { reasonOf } from './errors';
import { createQueue } from './queue';
import type { Conversation, ConversationState } from './state';
import type { Store } from './store';

/** The Conversation in progress, as Conversations follows it. */
interface ConversationInProgress {
  readonly id: number;
  readonly startedAt: number;
  /** Whether it is a Call, which the call's end closes rather than a silence. */
  readonly call: boolean;
  /** Whether some of its audio has an estimated time. */
  approximateDate: boolean;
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
  audio: string | null;
  call: number;
  approximate_date: number;
};

/** The state a row holds, which this version of the app must know. */
function stateOf(row: ConversationRow): ConversationState {
  switch (row.state) {
    case 'inProgress':
    case 'pending':
    case 'transcribed':
    case 'failed':
      return row.state;
    default:
      throw new Error(`Conversation ${row.id} has an unknown state: ${row.state}`);
  }
}

/**
 * Cuts the speech found in the audio into Conversations, and keeps them in the database. A Conversation closes
 * once the silence after its last speech has lasted `silenceDuration()`, or at a phone call's start; the speech during
 * the call is a Call, which the call's end closes. Times are milliseconds since the Unix epoch. The clock and timers
 * are the audio's: for the main Conversations, those of the Audio timeline (docs/adr/0005-one-audio-timeline.md).
 */
export function createConversations(
  ports: EnginePorts,
  store: Store<readonly Conversation[]>,
  silenceDuration: () => number,
) {
  const { database, files, timers, clock, logger } = ports;
  const audio = createConversationAudio(ports);
  let current: ConversationInProgress | null = null;
  let speaking = false;
  /** How far the audio has come. */
  let heardUntil = 0;
  /** Where the Conversation closed last ended; the next one starts no earlier. */
  let previousEnd = 0;
  /** When the phone call going on started, or null while there is none: what opens during a call is a Call. */
  let callStart: number | null = null;
  /** Whether the time of the frame heard last is an estimate: speech found in it opens a Conversation so dated. */
  let heardApproximate = false;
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
    // A Call starts with its call. Speech that went on when the previous Conversation closed is found again a little
    // after it began.
    const startedAt = Math.max(callStart ?? speechStart, previousEnd);
    const call = callStart !== null;
    const approximateDate = heardApproximate;
    const [row] = await database.all<{ id: number }>(
      'INSERT INTO conversations (started_at, state, call, approximate_date) VALUES (?, ?, ?, ?) RETURNING id',
      [startedAt, 'inProgress' satisfies ConversationState, call ? 1 : 0, approximateDate ? 1 : 0],
    );
    if (!row) throw new Error('The database did not return the new Conversation');
    audio.open(row.id, startedAt);
    const conversation: Conversation = {
      id: row.id,
      startedAt,
      durationMs: 0,
      state: 'inProgress',
      audioUri: null,
      call,
      approximateDate,
    };
    store.update((conversations) => [conversation, ...conversations]);
    current = {
      id: row.id,
      startedAt,
      call,
      approximateDate,
      lastSpeechEnd: null,
      cancelClose: null,
      stopCounting: countDuration(row.id, startedAt),
    };
    logger.write({ level: 'info', event: 'conversation.started', details: { id: row.id } });
  }

  /** Keeps in the database that the Conversation `id` closed at `endedAt`, with its audio file if it has one. */
  function saveClosed(id: number, endedAt: number, audioFile: string | null) {
    return database.run('UPDATE conversations SET ended_at = ?, state = ?, audio = ? WHERE id = ?', [
      endedAt,
      'pending' satisfies ConversationState,
      audioFile,
      id,
    ]);
  }

  async function close(endedAt: number, reason: 'silence' | 'user' | 'call') {
    if (!current) return;
    const { id, startedAt } = current;
    const audioFile = await audio.close(endedAt);
    await saveClosed(id, endedAt, audioFile);
    stopWaitingForSilence(current);
    current.stopCounting();
    current = null;
    previousEnd = endedAt;
    update(id, { durationMs: endedAt - startedAt, state: 'pending', audioUri: uriOf(audioFile) });
    logger.write({ level: 'info', event: 'conversation.closed', details: { id, reason } });
  }

  function uriOf(audioFile: string | null): string | null {
    return audioFile === null ? null : files.uri(audioFile);
  }

  /** Where the Conversation in progress ends if it closes now: at its last speech, or here if someone is speaking. */
  function endNow(conversation: ConversationInProgress): number {
    return speaking ? heardUntil : lastSpeechEndOf(conversation);
  }

  function lastSpeechEndOf(conversation: ConversationInProgress): number {
    return conversation.lastSpeechEnd ?? conversation.startedAt;
  }

  function stopWaitingForSilence(conversation: ConversationInProgress) {
    conversation.cancelClose?.();
    conversation.cancelClose = null;
  }

  /** The speech in the Conversation in progress ended at `at`: its silence starts there. */
  async function endSpeech(conversation: ConversationInProgress, at: number) {
    conversation.lastSpeechEnd = at;
    // Its audio up to there first, then where it ends if the app stops before it closes: the audio file built then
    // holds all of it.
    await audio.keep(at);
    await database.run('UPDATE conversations SET ended_at = ? WHERE id = ?', [at, conversation.id]);
    await closeAfterSilence();
  }

  /** Closes the Conversation in progress once its silence has lasted long enough, or now if it already has. */
  async function closeAfterSilence() {
    if (!current || current.call || speaking || current.lastSpeechEnd === null) return;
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
    /**
     * Lists the Conversations kept, after closing the one that was in progress when the app stopped: it ends where
     * its last speech ended, with its audio up to there.
     */
    load: () =>
      serially(async () => {
        const unfinished = await database.all<Pick<ConversationRow, 'id' | 'started_at' | 'ended_at'>>(
          'SELECT id, started_at, ended_at FROM conversations WHERE state = ?',
          ['inProgress' satisfies ConversationState],
        );
        for (const row of unfinished) {
          const endedAt = row.ended_at ?? row.started_at;
          const audioFile = await audio.finish(row.id, endedAt - row.started_at);
          await saveClosed(row.id, endedAt, audioFile);
        }
        const rows = await database.all<ConversationRow>(
          `SELECT id, started_at, ended_at, state, audio, call, approximate_date FROM conversations
           ORDER BY started_at DESC, id DESC`,
        );
        previousEnd = rows.reduce((end, row) => Math.max(end, row.ended_at ?? row.started_at), 0);
        store.update(() =>
          rows.map((row) => ({
            id: row.id,
            startedAt: row.started_at,
            durationMs: (row.ended_at ?? row.started_at) - row.started_at,
            state: stateOf(row),
            audioUri: uriOf(row.audio),
            call: row.call === 1,
            approximateDate: row.approximate_date === 1,
          })),
        );
      }),

    speechStarted: (at: number) =>
      serially(async () => {
        speaking = true;
        // The close falls behind while the phone sleeps: speech that comes after the silence has lasted is not
        // part of the Conversation that silence ended. No silence ends a Call.
        const silenceStart = current && !current.call ? current.lastSpeechEnd : null;
        if (silenceStart !== null && at - silenceStart >= silenceDuration()) await close(silenceStart, 'silence');
        if (!current) {
          await open(at);
          return;
        }
        stopWaitingForSilence(current);
        // The silence since its last speech is part of the Conversation.
        await audio.keep(at);
      }),

    speechEnded: (at: number) =>
      serially(async () => {
        speaking = false;
        if (current) await endSpeech(current, at);
      }),

    /** This frame of the audio came; `approximate` says that its time is an estimate, and so the Conversation's. */
    heard: (frame: AudioFrame, approximate = false) =>
      serially(async () => {
        heardUntil = frame.end;
        heardApproximate = approximate;
        audio.heard(frame);
        if (!approximate || !current || current.approximateDate) return;
        current.approximateDate = true;
        await database.run('UPDATE conversations SET approximate_date = 1 WHERE id = ?', [current.id]);
        update(current.id, { approximateDate: true });
      }),

    /**
     * The user closes the Conversation in progress, at its last speech, or here if someone is speaking. The speech in
     * the audio is detected afresh at the same time: speech that goes on opens the next Conversation.
     */
    closeConversation: () =>
      serially(async () => {
        if (current) await close(endNow(current), 'user');
        speaking = false;
      }),

    /**
     * The audio stops: Capture's with the connection, or the audio that the Audio timeline caught up with, where
     * Capture's goes on. Speech cut off ends where the audio stopped. The Conversation in progress stays open (ADR
     * 0005): the silence closes it once it has lasted, by the audio's time, unless the speech resumes.
     */
    audioEnded: () =>
      serially(async () => {
        if (!speaking) return;
        speaking = false;
        if (current) await endSpeech(current, heardUntil);
      }),

    /**
     * A phone call starts at `at`: the Conversation in progress closes, at the call's start if someone is speaking,
     * and what the Device hears until the call ends is a Call. The speech in the audio is detected afresh at the same
     * time: speech that goes on opens the Call.
     */
    callStarted: (at: number) =>
      serially(async () => {
        if (callStart !== null) return;
        callStart = at;
        if (current) await close(speaking ? Math.max(at, current.startedAt) : lastSpeechEndOf(current), 'call');
        speaking = false;
      }),

    /**
     * The phone call ends at `at`, and so does its Call, though its last speech ended before. The speech in the audio
     * is detected afresh at the same time: speech that goes on opens the next Conversation.
     */
    callEnded: (at: number) =>
      serially(async () => {
        if (callStart === null) return;
        callStart = null;
        if (current) await close(Math.max(at, speaking ? current.startedAt : lastSpeechEndOf(current)), 'call');
        speaking = false;
      }),

    /** The user chose another silence duration: it applies to the silence going on too. */
    silenceDurationChanged: () => serially(closeAfterSilence),

    /** Conversations closed elsewhere, such as those cut from retrieved audio, join the list at their times. */
    addClosed: (closed: readonly Conversation[]) =>
      serially(() => {
        store.update((conversations) =>
          [...closed, ...conversations].sort((a, b) => b.startedAt - a.startedAt || b.id - a.id),
        );
      }),

    /** Resolves once every change asked for so far is done, those that timers started included. */
    settled: () => serially(() => undefined),

    /** Where the Conversation closed last ended, from those kept once loaded: the next one starts no earlier. */
    lastEnd: () => previousEnd,
  };
}

export type Conversations = ReturnType<typeof createConversations>;
