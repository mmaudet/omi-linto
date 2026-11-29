import { readFileSync } from 'node:fs';

/** Audio the fake Device captures, as the Opus frames its firmware sends: 20 ms each, at 16 kHz (fixtures/README.md). */
export type OpusFrames = readonly Uint8Array[];

/** Each frame holds 20 ms of audio. */
export const FRAME_MS = 20;

/**
 * About 9 seconds of speech from a LibriVox recording, with half a second of digital silence on each side.
 * Measured on the decoded audio, the speech runs from 0.51 s to 8.44 s.
 */
export const speech: OpusFrames = readOpusFrames('speech.opus');
export const SPEECH_START_MS = 510;
export const SPEECH_END_MS = 8_440;

/** How long some audio lasts. */
export function durationOf(frames: OpusFrames): number {
  return frames.length * FRAME_MS;
}

const silentFrames: OpusFrames = readOpusFrames('silence.opus');

/** `ms` of digital silence, as the Device encodes it. */
export function silence(ms: number): OpusFrames {
  const count = Math.round(ms / FRAME_MS);
  return Array.from({ length: Math.ceil(count / silentFrames.length) }, () => silentFrames)
    .flat()
    .slice(0, count);
}

/** The frames from `fromMs` to `toMs` of some audio. */
export function excerpt(frames: OpusFrames, fromMs: number, toMs: number): OpusFrames {
  return frames.slice(Math.round(fromMs / FRAME_MS), Math.round(toMs / FRAME_MS));
}

/** Where `run` starts in `frames`, unchanged and in order, or -1 if `frames` do not hold it. */
export function indexOfRun(frames: OpusFrames, run: readonly Uint8Array[]): number {
  return frames.findIndex(
    (_, start) =>
      start + run.length <= frames.length &&
      run.every((packet, offset) => Buffer.from(packet).equals(frames[start + offset] ?? new Uint8Array(0))),
  );
}

/** The Opus packets of an Ogg Opus fixture (RFC 7845), without its two header packets. */
function readOpusFrames(name: string): OpusFrames {
  const bytes = readFileSync(new URL(`../fixtures/${name}`, import.meta.url));
  const packets: Uint8Array[] = [];
  let parts: Uint8Array[] = [];
  let page = 0;
  while (page < bytes.length) {
    // An Ogg page: a 27-byte header ending with the segment count, the segment table, then the segments.
    const segmentCount = bytes[page + 26] ?? 0;
    const segmentTable = bytes.subarray(page + 27, page + 27 + segmentCount);
    let segment = page + 27 + segmentCount;
    for (const size of segmentTable) {
      parts.push(bytes.subarray(segment, segment + size));
      segment += size;
      // A segment shorter than 255 bytes ends a packet.
      if (size < 255) {
        packets.push(Buffer.concat(parts));
        parts = [];
      }
    }
    page = segment;
  }
  return packets.slice(2);
}
