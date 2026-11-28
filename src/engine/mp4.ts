import { concat, uint16, uint32, uint32List } from './bytes';

/**
 * Opus packets in an MP4 file, as the Opus encapsulation in ISO base media files asks
 * (https://opus-codec.org/docs/opus_in_isobmff.html): one audio track, an Opus sample entry, a 'roll' sample group
 * and an edit list, in the boxes ffmpeg writes for Opus in MP4. The movie comes before the media data, so that a
 * player can start before it has read the whole file.
 */

/** MP4 counts Opus time at 48 kHz, whatever the rate the audio was captured at. */
export const TICKS_PER_MS = 48;

/** A decoder needs 80 ms of the packets before the point it starts from: four of the Device's 20 ms packets. */
const ROLL_DISTANCE = -4;

export interface OpusPacket {
  readonly bytes: Uint8Array;
  /** How long it plays, in 48 kHz ticks. */
  readonly ticks: number;
}

export interface OpusTrack {
  readonly packets: readonly OpusPacket[];
  /** Where playback starts in the packets, in ticks. */
  readonly startTicks: number;
  /** How long playback lasts, in ticks; no longer than the packets after the start. */
  readonly durationTicks: number;
  /** The rate the audio was captured at, which the Opus header records. */
  readonly inputSampleRate: number;
}

/** The MP4 file that holds the packets as they are. */
export function opusMp4({ packets, startTicks, durationTicks, inputSampleRate }: OpusTrack): Uint8Array {
  const mediaTicks = packets.reduce((total, packet) => total + packet.ticks, 0);
  const presentedTicks = Math.min(durationTicks, mediaTicks - startTicks);
  const payloadLength = packets.reduce((total, packet) => total + packet.bytes.length, 0);
  const fileType = box('ftyp', fourcc('isom'), uint32(0), fourcc('isom'), fourcc('iso2'), fourcc('mp41'));
  const movieWithChunkAt = (chunkOffset: number) =>
    movie({ packets, startTicks, presentedTicks, mediaTicks, inputSampleRate, chunkOffset });
  const mediaDataHeaderLength = 8;
  const headerLength = fileType.length + movieWithChunkAt(0).length + mediaDataHeaderLength;
  const file = new Uint8Array(headerLength + payloadLength);
  file.set(fileType);
  file.set(movieWithChunkAt(headerLength), fileType.length);
  file.set(concat([uint32(mediaDataHeaderLength + payloadLength), fourcc('mdat')]), headerLength - mediaDataHeaderLength);
  let offset = headerLength;
  for (const packet of packets) {
    file.set(packet.bytes, offset);
    offset += packet.bytes.length;
  }
  return file;
}

interface MovieLayout {
  readonly packets: readonly OpusPacket[];
  readonly startTicks: number;
  readonly presentedTicks: number;
  readonly mediaTicks: number;
  readonly inputSampleRate: number;
  /** Where the packets start in the file: they make a single chunk. */
  readonly chunkOffset: number;
}

const UNITY_MATRIX = uint32(0x0001_0000, 0, 0, 0, 0x0001_0000, 0, 0, 0, 0x4000_0000);
const TRACK_ID = 1;

function movie(layout: MovieLayout): Uint8Array {
  const { presentedTicks } = layout;
  const header = fullBox(
    'mvhd',
    0,
    0,
    uint32(0, 0, TICKS_PER_MS * 1000, presentedTicks),
    uint32(0x0001_0000), // rate 1.0
    uint16(0x0100, 0), // volume 1.0
    uint32(0, 0),
    UNITY_MATRIX,
    uint32(0, 0, 0, 0, 0, 0),
    uint32(TRACK_ID + 1),
  );
  return box('moov', header, track(layout));
}

function track(layout: MovieLayout): Uint8Array {
  const { startTicks, presentedTicks, mediaTicks, inputSampleRate, packets, chunkOffset } = layout;
  const enabledInMovie = 0x3;
  const header = fullBox(
    'tkhd',
    0,
    enabledInMovie,
    uint32(0, 0, TRACK_ID, 0, presentedTicks, 0, 0),
    uint16(0, 0, 0x0100, 0), // layer, alternate group, volume 1.0
    UNITY_MATRIX,
    uint32(0, 0), // width and height
  );
  // Playback starts and ends inside packets: the edit list trims the rest.
  const edits = box('edts', fullBox('elst', 0, 0, uint32(1, presentedTicks, startTicks), uint16(1, 0)));
  const undetermined = 0x55c4; // 'und', packed as ISO 639-2/T asks
  const mediaHeader = fullBox('mdhd', 0, 0, uint32(0, 0, TICKS_PER_MS * 1000, mediaTicks), uint16(undetermined, 0));
  const handler = fullBox('hdlr', 0, 0, uint32(0), fourcc('soun'), uint32(0, 0, 0), ascii('SoundHandler\0'));
  const selfContained = 0x1;
  const dataInformation = box('dinf', fullBox('dref', 0, 0, uint32(1), fullBox('url ', 0, selfContained)));
  const information = box(
    'minf',
    fullBox('smhd', 0, 0, uint16(0, 0)),
    dataInformation,
    sampleTable(packets, inputSampleRate, chunkOffset),
  );
  return box('trak', header, edits, box('mdia', mediaHeader, handler, information));
}

function sampleTable(packets: readonly OpusPacket[], inputSampleRate: number, chunkOffset: number): Uint8Array {
  const count = packets.length;
  // The packets hold no priming samples (PreSkip 0): they come from the middle of the Device's stream, and the edit
  // list alone says where playback starts.
  const opusHeader = box('dOps', uint8(0, 1), uint16(0), uint32(inputSampleRate), uint16(0), uint8(0));
  const sampleEntry = box(
    'Opus',
    uint8(0, 0, 0, 0, 0, 0),
    uint16(1), // data reference index
    uint32(0, 0),
    uint16(1, 16, 0, 0), // channel count, sample size, pre-defined, reserved
    uint32(TICKS_PER_MS * 1000 * 0x1_0000), // 48 kHz, as 16.16 fixed point
    opusHeader,
  );
  const firstWithRoll = Math.min(count, -ROLL_DISTANCE);
  const rollGroups = [uint32(firstWithRoll, 0), ...(count > firstWithRoll ? [uint32(count - firstWithRoll, 1)] : [])];
  return box(
    'stbl',
    fullBox('stsd', 0, 0, uint32(1), sampleEntry),
    timeToSample(packets),
    fullBox('stsc', 0, 0, uint32(1, 1, count, 1)),
    fullBox('stsz', 0, 0, uint32(0, count), uint32List(packets.map((packet) => packet.bytes.length))),
    fullBox('stco', 0, 0, uint32(1, chunkOffset)),
    fullBox('sgpd', 1, 0, fourcc('roll'), uint32(2, 1), uint16(ROLL_DISTANCE)),
    fullBox('sbgp', 0, 0, fourcc('roll'), uint32(rollGroups.length), ...rollGroups),
  );
}

/** Each run of packets of the same duration. */
function timeToSample(packets: readonly OpusPacket[]): Uint8Array {
  const runs: { count: number; ticks: number }[] = [];
  for (const { ticks } of packets) {
    const last = runs.at(-1);
    if (last?.ticks === ticks) last.count += 1;
    else runs.push({ count: 1, ticks });
  }
  return fullBox('stts', 0, 0, uint32(runs.length), uint32List(runs.flatMap(({ count, ticks }) => [count, ticks])));
}

function box(type: string, ...parts: readonly Uint8Array[]): Uint8Array {
  const body = concat(parts);
  return concat([uint32(8 + body.length), fourcc(type), body]);
}

function fullBox(type: string, version: number, flags: number, ...parts: readonly Uint8Array[]): Uint8Array {
  return box(type, uint32(((version << 24) | flags) >>> 0), ...parts);
}

function uint8(...values: readonly number[]): Uint8Array {
  return Uint8Array.from(values);
}

function fourcc(code: string): Uint8Array {
  return ascii(code);
}

function ascii(text: string): Uint8Array {
  return Uint8Array.from(text, (character) => character.charCodeAt(0));
}
