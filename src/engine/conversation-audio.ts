import { concat, uint16, uint32 } from './bytes';
import type { EnginePorts } from './engine';
import { reasonOf } from './errors';
import { opusMp4, TICKS_PER_MS, type OpusPacket } from './mp4';
import { SAMPLE_RATE, SILENT_FRAME } from './opus';

/** One of the Device's frames, as Capture received it. */
export interface AudioFrame {
  /** The Opus packet the Device sent. */
  readonly opus: Uint8Array;
  /** When the Device captured the start and the end of the frame, in milliseconds since the Unix epoch. */
  readonly start: number;
  readonly end: number;
}

/**
 * The frames kept while no Conversation is in progress, from which the next one takes its first frames: half a
 * second, where Capture finds speech at most 94 ms after it starts (the speech detector's window and padding).
 */
const PRE_ROLL_FRAMES = 25;

/** What fills the time the Device sent no audio, so that the file keeps time with the Conversation. */
const SILENCE = SILENT_FRAME;
const SILENCE_MS = 20;

/** A time in milliseconds, in the ticks of the audio file. */
function ticksOf(ms: number): number {
  return Math.round(ms * TICKS_PER_MS);
}

/** The Conversation in progress, as its audio is written. */
interface ConversationInProgress {
  readonly id: number;
  readonly startedAt: number;
  /** Where the audio written so far ends, by the Conversation's clock; null before its first frame is written. */
  writtenUntil: number | null;
  /** Whether writing has failed: the Conversation then keeps no audio. */
  failed: boolean;
}

/** The audio file of a Conversation, by its identifier. */
function audioFileOf(id: number): string {
  return `audio/${id}.m4a`;
}

/**
 * The frames of a Conversation in progress, written as they become its own: a header with where playback starts in
 * the first packet, in ticks (32 bits), then a record for each packet: its length and ticks (16 bits each), then the
 * packet. Written as it goes, it survives the app's process; the Conversation's audio file is built from it once it
 * closes.
 */
function framesFileOf(id: number): string {
  return `audio/${id}.frames`;
}

/** A packet's record in the frames file. */
function recordOf(opus: Uint8Array, durationMs: number): Uint8Array {
  return concat([uint16(opus.length, ticksOf(durationMs)), opus]);
}

/** The records of `count` packets of silence, in one piece: a silence of minutes takes thousands of them. */
function silenceRecords(count: number): Uint8Array {
  const record = recordOf(SILENCE, SILENCE_MS);
  const records = new Uint8Array(count * record.length);
  for (let index = 0; index < count; index++) records.set(record, index * record.length);
  return records;
}

/**
 * Keeps the audio of each Conversation in a file of its own, made of the Device's frames as they came, and nothing
 * of the audio no Conversation covers. Frames wait in memory until the speech they hold ends: only then is it known
 * whether they belong to the Conversation.
 */
export function createConversationAudio({ files, logger }: EnginePorts) {
  /** Frames received and not yet written, in the order they came. */
  let pending: AudioFrame[] = [];
  let current: ConversationInProgress | null = null;

  /** Logs that the audio of the Conversation `id` failed at the step `event` names. */
  function logFailure(event: string, id: number, error: unknown) {
    logger.write({ level: 'error', event, details: { id, reason: reasonOf(error) } });
  }

  /** Deletes a file of the Conversation `id`'s audio, if it is there; a failure is only logged. */
  async function remove(id: number, name: string) {
    await files.delete(name).catch((error: unknown) => {
      logFailure('audio.deleteFailed', id, error);
    });
  }

  /**
   * The records the frames add to the Conversation's frames file, after its header if they are its first, with silence
   * where the Device sent no audio before them.
   */
  function recordsOf(conversation: ConversationInProgress, frames: readonly AudioFrame[]): Uint8Array {
    const records: Uint8Array[] = [];
    for (const frame of frames) {
      if (conversation.writtenUntil === null) {
        // Playback starts inside the first frame, or before it for a Call, which starts with its call.
        records.push(uint32(Math.max(0, ticksOf(conversation.startedAt - frame.start))));
        conversation.writtenUntil = Math.min(frame.start, conversation.startedAt);
      }
      records.push(silenceUntil(conversation, frame.start), recordOf(frame.opus, frame.end - frame.start));
      conversation.writtenUntil += frame.end - frame.start;
    }
    return concat(records);
  }

  /**
   * The silence that brings the Conversation's frames file to `until`, from where its records have got to: none before
   * its first frame, or if they reach `until` already.
   */
  function silenceUntil(conversation: ConversationInProgress, until: number): Uint8Array {
    const { writtenUntil } = conversation;
    if (writtenUntil === null) return new Uint8Array(0);
    // Counted from the file's own length, so that rounding to whole packets does not add up from gap to gap.
    const missing = Math.round((until - writtenUntil) / SILENCE_MS);
    if (missing <= 0) return new Uint8Array(0);
    conversation.writtenUntil = writtenUntil + missing * SILENCE_MS;
    return silenceRecords(missing);
  }

  /** Adds records to the Conversation's frames file. Once writing fails, the Conversation keeps no audio. */
  async function write(conversation: ConversationInProgress, records: Uint8Array) {
    if (records.length === 0 || conversation.failed) return;
    try {
      await files.append(framesFileOf(conversation.id), records);
    } catch (error) {
      conversation.failed = true;
      logFailure('audio.writeFailed', conversation.id, error);
    }
  }

  /** Writes the frames of the Conversation in progress that start before `until`. */
  async function keep(until: number) {
    const conversation = current;
    if (!conversation) return;
    const next = pending.findIndex((frame) => frame.start >= until);
    const frames = next === -1 ? pending : pending.slice(0, next);
    pending = pending.slice(frames.length);
    if (frames.length === 0 || conversation.failed) return;
    await write(conversation, recordsOf(conversation, frames));
  }

  /**
   * Builds the audio file of a Conversation from its frames file, and returns its name, or null if it has no audio.
   * It may run again on a Conversation whose file it has built, if the app stopped before the Conversation closed.
   */
  async function finish(id: number, durationMs: number): Promise<string | null> {
    const name = audioFileOf(id);
    try {
      const frames = await files.read(framesFileOf(id));
      if (frames) {
        const { startTicks, packets } = readFrames(frames);
        const durationTicks = ticksOf(durationMs);
        if (packets.length > 0 && durationTicks > 0) {
          await files.write(name, opusMp4({ packets, startTicks, durationTicks, inputSampleRate: SAMPLE_RATE }));
        }
      }
      return (await files.exists(name)) ? name : null;
    } catch (error) {
      logFailure('audio.finishFailed', id, error);
      await remove(id, name);
      return null;
    } finally {
      // Its audio file now holds all of it, or the Conversation keeps no audio.
      await remove(id, framesFileOf(id));
    }
  }

  return {
    /** Capture received this frame. */
    heard(frame: AudioFrame) {
      pending.push(frame);
      if (!current) pending = pending.slice(-PRE_ROLL_FRAMES);
    },

    /** The Conversation `id` starts at `startedAt`: the audio from there on is its own. */
    open(id: number, startedAt: number) {
      current = { id, startedAt, writtenUntil: null, failed: false };
      pending = pending.filter((frame) => frame.end > startedAt);
    },

    /** The Conversation in progress keeps its audio up to `until`, where its speech ended. */
    keep,

    /** The Conversation in progress ends at `endedAt`. Returns the name of its audio file, or null if it has none. */
    async close(endedAt: number): Promise<string | null> {
      const conversation = current;
      if (!conversation) return null;
      await keep(endedAt);
      // Its file lasts as long as it, though the Device may have sent no audio since its last frame: a Call ends with
      // its call.
      await write(conversation, silenceUntil(conversation, endedAt));
      current = null;
      pending = pending.slice(-PRE_ROLL_FRAMES);
      if (!conversation.failed) return finish(conversation.id, endedAt - conversation.startedAt);
      // Audio missing in the middle would put what follows at the wrong time: the Conversation keeps none.
      await remove(conversation.id, framesFileOf(conversation.id));
      return null;
    },

    /** Builds the audio file of a Conversation that was in progress when the app stopped. */
    finish,
  };
}

/** The packets in a frames file, and where playback starts in them. A packet cut off by the app's end is left out. */
function readFrames(bytes: Uint8Array): { startTicks: number; packets: OpusPacket[] } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const packets: OpusPacket[] = [];
  if (bytes.length < 4) return { startTicks: 0, packets };
  let offset = 4;
  while (offset + 4 <= bytes.length) {
    const length = view.getUint16(offset);
    const ticks = view.getUint16(offset + 2);
    if (offset + 4 + length > bytes.length) break;
    packets.push({ bytes: bytes.subarray(offset + 4, offset + 4 + length), ticks });
    offset += 4 + length;
  }
  return { startTicks: view.getUint32(0), packets };
}
