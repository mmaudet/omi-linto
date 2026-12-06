import type { Advertisement } from './device-link';

// The Omi protocol as the official app speaks it (BasedHardware/omi at 799aa28,
// app/lib/services/devices/models.dart).

/** The Omi audio service. Every Device advertises it, which is how the official app recognizes one. */
export const OMI_SERVICE = '19b10000-e8f2-537e-4f6c-d104768a1214';
/** The characteristic on which the Device notifies the audio it captures. */
export const AUDIO_DATA = '19b10001-e8f2-537e-4f6c-d104768a1214';

/** The standard Bluetooth Battery service, whose level characteristic holds a percentage in one byte. */
export const BATTERY_SERVICE = '0000180f-0000-1000-8000-00805f9b34fb';
export const BATTERY_LEVEL = '00002a19-0000-1000-8000-00805f9b34fb';

/**
 * The time sync service (omi/firmware/omi/src/transport.c at 799aa28): the phone writes the time to set the
 * Device's clock, and reads the Device's time, both in seconds since the Unix epoch on 4 bytes, little-endian. The
 * Device reads 0 while its clock is not set. It keeps the time written, and sets its clock to it again each time it
 * starts (rtc.c): a Device that restarts runs behind by the time since the phone last set its clock.
 */
export const TIME_SERVICE = '19b10030-e8f2-537e-4f6c-d104768a1214';
export const TIME_WRITE = '19b10031-e8f2-537e-4f6c-d104768a1214';
export const TIME_READ = '19b10032-e8f2-537e-4f6c-d104768a1214';

/**
 * The settings service (BasedHardware/omi at 3f9c5c7, firmware/omi/src/lib/core/transport.c): the microphone's gain,
 * one byte from 0 to 8, which the Device applies at once and keeps through restarts. The firmware has no mute of its
 * own: it calls the lowest level mute (firmware/omi/src/mic.c).
 */
export const SETTINGS_SERVICE = '19b10010-e8f2-537e-4f6c-d104768a1214';
export const MIC_GAIN = '19b10012-e8f2-537e-4f6c-d104768a1214';
export const MUTED_MIC_GAIN = 0;
/** The gain of a Device whose gain was never written (DEFAULT_MIC_GAIN in firmware/omi/src/settings.c). */
export const DEFAULT_MIC_GAIN = 6;

/**
 * The button service (firmware/omi/src/lib/core/button.c at 3f9c5c7): the Device notifies what the wearer did as two
 * 32-bit integers, little-endian, the event first: 1 for a single tap, 2 for a double tap, then 5 once the button is
 * released.
 */
export const BUTTON_SERVICE = '23ba7924-0000-1000-7450-346eac492e92';
export const BUTTON_STATE = '23ba7925-0000-1000-7450-346eac492e92';

export type ButtonTap = 'single' | 'double';

/** The tap the Device's button notified, or null for any other event. */
export function decodeButtonTap(value: Uint8Array): ButtonTap | null {
  if (value.length < 4) return null;
  const event = new DataView(value.buffer, value.byteOffset, 4).getInt32(0, true);
  return event === 1 ? 'single' : event === 2 ? 'double' : null;
}

/**
 * The haptic service (firmware/omi/src/haptic.c at 3f9c5c7): the phone writes 1, 2 or 3 for a vibration of 100, 300
 * or 500 ms.
 */
export const HAPTIC_SERVICE = 'cab1ab95-2ea5-4f4d-bb56-874b72cfc984';
export const HAPTIC = 'cab1ab96-2ea5-4f4d-bb56-874b72cfc984';
export const VIBRATION_100_MS = 1;
export const VIBRATION_300_MS = 2;

/** The time to write to set the Device's clock to `now`, in milliseconds since the Unix epoch. */
export function clockTimeValue(now: number): Uint8Array {
  const value = new DataView(new ArrayBuffer(4));
  value.setUint32(0, Math.floor(now / 1000), true);
  return new Uint8Array(value.buffer);
}

/**
 * The Device's time, in milliseconds since the Unix epoch, in the middle of the second it reads; null while its clock
 * is not set, or if the value is not a time.
 */
export function decodeClockTime(value: Uint8Array): number | null {
  if (value.length !== 4) return null;
  const seconds = new DataView(value.buffer, value.byteOffset, 4).getUint32(0, true);
  return seconds === 0 ? null : seconds * 1000 + 500;
}

/** The Device link hands over UUIDs in lower case, the form of these constants. */
export function isDevice(advertisement: Advertisement): boolean {
  return advertisement.serviceUuids.includes(OMI_SERVICE);
}

/** The battery percentage, or null when the value is not one. */
export function decodeBatteryLevel(value: Uint8Array): number | null {
  const level = value[0];
  return level !== undefined && level <= 100 ? level : null;
}

/**
 * Rebuilds the Device's audio frames from its notifications, as the official app does (app/lib/utils/audio/
 * wav_bytes.dart). Each notification holds a packet number that counts every notification on 16 bits
 * (little-endian), the index of the fragment within its frame, then the fragment. A frame is complete when the next
 * frame's first fragment arrives. A frame that misses a notification is dropped.
 */
export function createFrameAssembler() {
  let lastPacket: number | null = null;
  /** The fragments of the frame being received; empty while waiting for a frame's first fragment. */
  let fragments: Uint8Array[] = [];
  let missedNotifications = 0;

  return {
    /** How many notifications never came, by the packet numbers skipped. */
    get missedNotifications() {
      return missedNotifications;
    },

    /** Takes the next notification, and returns the frame it completed, if any. */
    push(notification: Uint8Array): Uint8Array | null {
      const [low = 0, high = 0, index = 0] = notification;
      if (notification.length <= 3) return null;
      const packet = low | (high << 8);
      const skipped = lastPacket === null ? 0 : (packet - lastPacket - 1) & 0xffff;
      const missed = skipped > 0;
      missedNotifications += skipped;
      lastPacket = packet;
      const fragment = notification.subarray(3);
      if (index === 0) {
        const frame = fragments.length > 0 && !missed ? concat(fragments) : null;
        fragments = [fragment];
        return frame;
      }
      if (missed || index !== fragments.length) fragments = [];
      else fragments.push(fragment);
      return null;
    },
  };
}

// The storage service, through which the phone retrieves the Offline recordings: the Device keeps its audio in a
// ring of numbered records while it is not connected to the phone, and frees records only once the phone says it has
// kept them (omi/firmware/omi/src/lib/core/storage.c and custody.h, and omi/firmware/omi/src/sd_card.c, at the same
// commit). Firmware from before that custody frees records as it sends them, and names no ring (the official app's
// app/lib/services/wals/PENDANT_RING_CUSTODY.md, sections 1 and 2). The phone writes commands to the control
// characteristic, which notifies the answers. Numbers are big-endian.

export const STORAGE_SERVICE = '30295780-4301-eabd-2904-2849adfeae43';
export const STORAGE_CONTROL = '30295781-4301-eabd-2904-2849adfeae43';

/** A record: when the Device wrote it (4 bytes), then 440 bytes of frames, each after its length (1 byte). */
export const RECORD_BYTES = 444;
/** Each frame holds 20 ms of audio: 320 samples at 16 kHz (CODEC_PACKAGE_SAMPLES in the firmware's config.h). */
export const FRAME_MS = 20;
/**
 * About how much audio a record holds: its 439 bytes of frames, at 32 kb/s (CODEC_OPUS_BITRATE in config.h), take
 * some five frames of 80 bytes, each after its length.
 */
export const RECORD_AUDIO_MS = 100;
const RECORD_HEADER_BYTES = 4;
/**
 * No frame takes the last byte of a record's frames: the Device's packing leaves it free. A frame that would not fit
 * goes to the next record; firmware from before custody still writes its length in this one, before stale bytes.
 */
const RECORD_FRAMES_LIMIT = RECORD_BYTES - RECORD_HEADER_BYTES - 1;
/** Set in a record's time when the Device's clock was not set: the time is then in seconds since it started. */
const SINCE_START = 0x8000_0000;

const COMMAND = { stop: 0x03, info: 0x10, read: 0x11, advance: 0x12, advanceInRing: 0x15 } as const;
const NOTICE = { ack: 0x01, info: 0x02, data: 0x03, done: 0x04, readBegin: 0x05 } as const;
/** The Device frees records only once the phone acknowledges them, and names its ring for the phone to do so. */
const CUSTODY = 0x01 | 0x08;

/** What the Device keeps, as it answers the INFO command. */
export interface StorageInfo {
  /** The first record the phone has not acknowledged. */
  readonly readSeq: number;
  /** The record the Device writes next. */
  readonly writeSeq: number;
  /** The size of a record, in bytes: this app reads records of RECORD_BYTES only. */
  readonly recordBytes: number;
  /**
   * The records the Device overwrote, unsent, because its storage was full: since the ring began, or since its storage
   * was last erased.
   */
  readonly droppedRecords: number;
  /**
   * The ring's identifier, in hexadecimal: erasing the ring starts another one. Null from a Device whose firmware
   * frees records as it sends them, which names no ring.
   */
  readonly ringId: string | null;
}

/** An answer of the Device on the control characteristic. Sequence numbers count records. */
export type StorageNotice =
  | { readonly kind: 'ack'; readonly status: number }
  | { readonly kind: 'info'; readonly info: StorageInfo }
  | { readonly kind: 'readBegin'; readonly start: number; readonly count: number }
  | { readonly kind: 'data'; readonly bytes: Uint8Array }
  | { readonly kind: 'done'; readonly status: number; readonly next: number };

/** The ACK status of a command that succeeded. */
export const STORAGE_OK = 0;
/** The ACK status of a command the Device cannot serve yet, as while its SD card mounts after a connection. */
export const STORAGE_NOT_READY = 9;
/**
 * The ACK status of an ADVANCE past the last record, or, from a Device that frees records as it sends them, before
 * the first record it keeps.
 */
export const STORAGE_OUT_OF_RANGE = 10;

/** A record kept by the Device. */
export interface StorageRecord {
  /**
   * When the Device wrote it, in milliseconds since the Unix epoch, or since the Device started (`sinceStart`). The
   * Device counts whole seconds.
   */
  readonly writtenAt: number;
  readonly sinceStart: boolean;
  readonly frames: readonly Uint8Array[];
}

/** Asks what the Device keeps; it answers with an INFO notice. */
export function infoCommand(): Uint8Array {
  return Uint8Array.of(COMMAND.info);
}

/** Asks for `count` records from `start`: a READ_BEGIN notice, DATA notices, then a DONE notice. */
export function readCommand(start: number, count: number): Uint8Array {
  const command = new DataView(new ArrayBuffer(13));
  command.setUint8(0, COMMAND.read);
  setUint64(command, 1, start);
  command.setUint32(9, count);
  return new Uint8Array(command.buffer);
}

/**
 * Tells the Device the phone has kept the records before `next`, so that it frees them. It answers with an ACK, which
 * refuses the command if the ring is no longer `ringId`; without a ring, the command names none.
 */
export function advanceCommand(ringId: string | null, next: number): Uint8Array {
  if (ringId === null) {
    const command = new DataView(new ArrayBuffer(9));
    command.setUint8(0, COMMAND.advance);
    setUint64(command, 1, next);
    return new Uint8Array(command.buffer);
  }
  const command = new Uint8Array(17);
  command[0] = COMMAND.advanceInRing;
  for (let index = 0; index < 8; index++) command[1 + index] = parseInt(ringId.slice(2 * index, 2 * index + 2), 16);
  setUint64(new DataView(command.buffer), 9, next);
  return command;
}

/** Stops the transfer under way, if any; the Device does not answer. */
export function stopCommand(): Uint8Array {
  return Uint8Array.of(COMMAND.stop);
}

/** The Device's answer, or null if it is not one this app knows. */
export function readStorageNotice(value: Uint8Array): StorageNotice | null {
  const view = new DataView(value.buffer, value.byteOffset, value.byteLength);
  switch (value[0]) {
    case NOTICE.ack:
      return value.length >= 2 ? { kind: 'ack', status: view.getUint8(1) } : null;
    case NOTICE.info:
      return value.length >= 31 ? { kind: 'info', info: readInfo(value, view) } : null;
    case NOTICE.readBegin:
      return value.length >= 13 ? { kind: 'readBegin', start: getUint64(view, 1), count: view.getUint32(9) } : null;
    case NOTICE.data:
      return { kind: 'data', bytes: value.subarray(1) };
    case NOTICE.done:
      return value.length >= 10 ? { kind: 'done', status: view.getUint8(1), next: getUint64(view, 2) } : null;
    default:
      return null;
  }
}

/**
 * The INFO notice: the read and write sequence numbers (8 bytes each), the ring's capacity in records (4), the
 * records dropped (8), the size of a record (2), the capabilities (1), the protocol's version (1), then the ring's
 * identifier (8). Firmware before the capabilities sends only the first 31 bytes.
 */
function readInfo(value: Uint8Array, view: DataView): StorageInfo {
  const custody = value.length >= 41 && (view.getUint8(31) & CUSTODY) === CUSTODY;
  return {
    readSeq: getUint64(view, 1),
    writeSeq: getUint64(view, 9),
    droppedRecords: getUint64(view, 21),
    recordBytes: view.getUint16(29),
    ringId: custody ? hex(value.subarray(33, 41)) : null,
  };
}

/** The records in the bytes of a transfer, which holds whole records. */
export function readStorageRecords(bytes: Uint8Array): StorageRecord[] {
  const records: StorageRecord[] = [];
  for (let offset = 0; offset + RECORD_BYTES <= bytes.length; offset += RECORD_BYTES) {
    const record = bytes.subarray(offset, offset + RECORD_BYTES);
    const time = new DataView(record.buffer, record.byteOffset, RECORD_HEADER_BYTES).getUint32(0);
    records.push({
      writtenAt: (time & ~SINCE_START) * 1000,
      sinceStart: (time & SINCE_START) !== 0,
      frames: framesOf(record.subarray(RECORD_HEADER_BYTES)),
    });
  }
  return records;
}

/** The frames of a record, each after its length; a zero length, or a frame that would overrun, ends them. */
function framesOf(payload: Uint8Array): Uint8Array[] {
  const frames: Uint8Array[] = [];
  let offset = 0;
  while (offset < RECORD_FRAMES_LIMIT) {
    const length = payload[offset] ?? 0;
    if (length === 0 || offset + 1 + length > RECORD_FRAMES_LIMIT) break;
    frames.push(payload.subarray(offset + 1, offset + 1 + length));
    offset += 1 + length;
  }
  return frames;
}

/** Sequence numbers are 64-bit; records counted since the Unix epoch at 50 a second would not reach 2^53. */
function getUint64(view: DataView, offset: number): number {
  return view.getUint32(offset) * 2 ** 32 + view.getUint32(offset + 4);
}

function setUint64(view: DataView, offset: number, value: number): void {
  view.setUint32(offset, Math.floor(value / 2 ** 32));
  view.setUint32(offset + 4, value >>> 0);
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const whole = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    whole.set(part, offset);
    offset += part.length;
  }
  return whole;
}
