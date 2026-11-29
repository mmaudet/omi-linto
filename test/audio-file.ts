import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { createFile, MP4BoxBuffer, type Box, type Movie, type Sample } from 'mp4box';
import { OpusDecoder } from 'opus-decoder';

import type { Conversation } from '../src/engine';

/** An audio file of the app as a standard media tool reads it: GPAC's mp4box.js. */
export interface AudioFile {
  /** The codec of its only track. */
  readonly codec: string;
  readonly channelCount: number;
  /** The rate the audio was captured at, from the Opus header. */
  readonly inputSampleRate: number;
  /** How long it plays. */
  readonly durationMs: number;
  /** Where playback starts in the decoded audio. */
  readonly startMs: number;
  /** Its Opus packets, in order. */
  readonly packets: readonly Uint8Array[];
}

/** The Opus header of a sample entry (Opus in ISOBMFF, 4.3.2). */
function isOpusHeader(box: Box): box is Box & { readonly InputSampleRate: number } {
  return box.type === 'dOps';
}

/** Reads the audio file at `uri`, and fails unless it holds a single track with an Opus header. */
export function readAudioFile(uri: string): AudioFile {
  const bytes = readFileSync(fileURLToPath(uri));
  const file = createFile();
  const read: { movie?: Movie; samples: Sample[] } = { samples: [] };
  file.onReady = (movie) => {
    read.movie = movie;
    for (const track of movie.tracks) file.setExtractionOptions(track.id, null, { nbSamples: Number.MAX_SAFE_INTEGER });
    file.start();
  };
  file.onSamples = (_id, _user, samples) => {
    // One by one: spread into arguments, the samples of a long file would overflow the call stack.
    for (const sample of samples) read.samples.push(sample);
  };
  file.appendBuffer(MP4BoxBuffer.fromArrayBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), 0));
  file.flush();

  const { movie, samples } = read;
  const [track, ...otherTracks] = movie?.tracks ?? [];
  if (!movie || !track || otherTracks.length > 0) throw new Error('The file does not hold a single track');
  const header = file.getTrackById(track.id).mdia.minf.stbl.stsd.entries[0]?.boxes?.find(isOpusHeader);
  if (!header) throw new Error('The track has no Opus header');
  return {
    codec: track.codec,
    channelCount: track.audio?.channel_count ?? 0,
    inputSampleRate: header.InputSampleRate,
    durationMs: (movie.duration / movie.timescale) * 1000,
    startMs: ((track.edits?.[0]?.media_time ?? 0) / track.timescale) * 1000,
    packets: samples.map((sample) => {
      if (!sample.data) throw new Error(`Sample ${sample.number} has no data`);
      return sample.data;
    }),
  };
}

/** The audio file of a Conversation, read by a standard media tool. */
export function audioOf(conversation: Conversation | undefined): AudioFile {
  if (!conversation?.audioUri) throw new Error('The Conversation has no audio');
  return readAudioFile(conversation.audioUri);
}

/** Opus packets decoded in order, as samples at 16 kHz. */
export async function decodePackets(packets: readonly Uint8Array[]): Promise<Float32Array> {
  const decoder = new OpusDecoder({ sampleRate: 16_000, channels: 1, preSkip: 0 });
  await decoder.ready;
  const decoded = packets.map((packet) => {
    const { channelData, samplesDecoded } = decoder.decodeFrame(packet);
    return (channelData[0] ?? new Float32Array(0)).slice(0, samplesDecoded);
  });
  decoder.free();
  const audio = new Float32Array(decoded.reduce((length, samples) => length + samples.length, 0));
  let offset = 0;
  for (const samples of decoded) {
    audio.set(samples, offset);
    offset += samples.length;
  }
  return audio;
}

/** What a player plays of the file, as samples at 16 kHz: its packets decoded, from its start, for its duration. */
export async function playAudioFile(file: AudioFile): Promise<Float32Array> {
  const audio = await decodePackets(file.packets);
  const start = Math.round(file.startMs * 16);
  return audio.slice(start, start + Math.round(file.durationMs * 16));
}

/** How loud the audio is from `fromMs` to `toMs`: the root mean square of its 16 kHz samples. */
export function loudness(audio: Float32Array, fromMs: number, toMs: number): number {
  const samples = audio.subarray(Math.round(fromMs * 16), Math.round(toMs * 16));
  if (samples.length === 0) throw new Error(`The audio ends before ${fromMs} ms`);
  return Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
}
