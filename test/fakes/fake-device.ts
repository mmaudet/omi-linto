import type { Advertisement } from '../../src/engine';

// The Device as its firmware presents it (BasedHardware/omi at 799aa28, omi/firmware/omi/src/lib/core/transport.c
// and omi/firmware/omi/omi.conf). The advertising data carries the Omi audio service; the scan response carries
// the Device Information service and the name. The battery uses the standard Battery service (Bluetooth SIG
// assigned numbers 0x180F and 0x2A19). These literals are kept apart from the engine's own constants on purpose,
// so that a wrong UUID in the engine fails a test instead of being copied here.
const OMI_AUDIO_SERVICE = '19b10000-e8f2-537e-4f6c-d104768a1214';
const AUDIO_DATA = '19b10001-e8f2-537e-4f6c-d104768a1214';
const DEVICE_INFORMATION_SERVICE = '0000180a-0000-1000-8000-00805f9b34fb';
const BATTERY_SERVICE = '0000180f-0000-1000-8000-00805f9b34fb';
const BATTERY_LEVEL = '00002a19-0000-1000-8000-00805f9b34fb';

// The storage service, through which the phone retrieves what the Device kept while no phone received its audio
// (storage.c, custody.c and custody.h in the same directory). The phone writes commands to the control
// characteristic, which notifies the answers. Numbers are big-endian. Firmware from before that custody (the official
// app's app/lib/services/wals/PENDANT_RING_CUSTODY.md, sections 1 and 2) answers INFO without the capabilities and
// the ring's identifier, frees records as it sends them, and refuses to free records it no longer keeps.
const STORAGE_SERVICE = '30295780-4301-eabd-2904-2849adfeae43';
const STORAGE_CONTROL = '30295781-4301-eabd-2904-2849adfeae43';
const COMMAND = { stop: 0x03, info: 0x10, read: 0x11, advance: 0x12, clear: 0x13, advanceInRing: 0x15 } as const;
const NOTICE = { ack: 0x01, info: 0x02, data: 0x03, done: 0x04, readBegin: 0x05 } as const;
const STATUS = { ok: 0, invalid: 6, notReady: 9, outOfRange: 10, otherRing: 11 } as const;

/** A record of the ring: when the Device wrote it, in seconds (4 bytes), then frames, each after its length (1 byte). */
const RECORD_BYTES = 444;
const RECORD_FRAMES_BYTES = 440;
/** Set in a record's time while the Device's clock is not set: the time is then in seconds since it started. */
const SINCE_START = 0x8000_0000;
/** The Device takes its clock's time for a record only from this time on, in seconds (OMI_TS_MIN_UTC in custody.h). */
const MIN_CLOCK_TIME = 1_700_000_000;

// The time sync service (transport.c): the phone writes the time, in seconds since the Unix epoch on 4 bytes in the
// Device's byte order, little-endian, and reads the Device's time the same way, 0 while its clock is not set. The
// Device keeps the time written, and on each start sets its clock to it again (rtc.c).
const TIME_SERVICE = '19b10030-e8f2-537e-4f6c-d104768a1214';
const TIME_WRITE = '19b10031-e8f2-537e-4f6c-d104768a1214';
const TIME_READ = '19b10032-e8f2-537e-4f6c-d104768a1214';
// The settings service (transport.c at 3f9c5c7, as the local checkout of BasedHardware/omi has it): the phone reads and
// writes the microphone's gain, one byte from 0 to 8, which the Device applies at once and keeps through restarts
// (settings.c). It caps a higher level at 8. mic.c calls level 0 mute; whether the microphone still hears at that level
// is for a real Device to tell, so the fake sends and keeps what it hears at any level.
const SETTINGS_SERVICE = '19b10010-e8f2-537e-4f6c-d104768a1214';
const MIC_GAIN = '19b10012-e8f2-537e-4f6c-d104768a1214';
/** The gain of a Device whose gain was never written (DEFAULT_MIC_GAIN in settings.c). */
const DEFAULT_MIC_GAIN = 6;
const MAX_MIC_GAIN = 8;

// The button service (button.c at 3f9c5c7): the Device notifies what the wearer did as two 32-bit integers in its byte
// order, little-endian, the event first, then 0: a single tap, or a double tap within 600 ms, then the release once the
// button stays up. A press of 3 s switches the Device off, which the fake leaves out.
const BUTTON_SERVICE = '23ba7924-0000-1000-7450-346eac492e92';
const BUTTON_STATE = '23ba7925-0000-1000-7450-346eac492e92';
const BUTTON_EVENT = { single: 1, double: 2, release: 5 } as const;

// The haptic service (haptic.c at 3f9c5c7): the phone writes 1, 2 or 3 for a vibration of 100, 300 or 500 ms; the
// Device ignores any other value.
const HAPTIC_SERVICE = 'cab1ab95-2ea5-4f4d-bb56-874b72cfc984';
const HAPTIC = 'cab1ab96-2ea5-4f4d-bb56-874b72cfc984';
const VIBRATION_MS: Readonly<Record<number, number>> = { 1: 100, 2: 300, 3: 500 };
/** The Device writes the record it is filling once no frame has come for a second (STORAGE_PACK_IDLE_FLUSH_MS). */
const IDLE_FLUSH_MS = 1_000;
/** Every capability of version 1 of the protocol (OMI_CAP_SUPPORTED_MASK), the phone's acknowledgement first. */
const CAPABILITIES = 0x0f;
const PROTOCOL_VERSION = 1;
/** Records an SD card of 8 GB holds. */
const RING_CAPACITY = 18_000_000;
/** Each DATA notification spends 3 bytes on the ATT header and 1 on what it is. */
const DATA_OVERHEAD = 4;

/**
 * The encoder never makes a frame longer than this: codec.c hands opus_encode a buffer of CODEC_OUTPUT_MAX_BYTES
 * (config.h), and transport.c drops anything longer.
 */
const MAX_FRAME_BYTES = 160;
/** Each notification spends 3 bytes on the ATT header and 3 on the packet header (push_to_gatt in transport.c). */
const NOTIFICATION_OVERHEAD = 6;

export interface FakeDeviceOptions {
  readonly name?: string;
  readonly rssi?: number;
  readonly batteryLevel?: number;
  /** The ATT MTU of the connection; the phone asks for 512, as Omi's own app does. */
  readonly mtu?: number;
  /** The phone misses one audio notification in this many. */
  readonly lossEvery?: number;
  /** Whether the firmware keeps records until the phone has kept them; true by default. */
  readonly custody?: boolean;
  /** Whether the Device's clock is set, as the official app sets it; true by default. */
  readonly clockSet?: boolean;
  /** How far ahead of the world's time the Device's clock runs, when set; 0 by default. */
  readonly clockAheadMs?: number;
  /** Whether the firmware has the time sync service, through which the phone reads and sets its clock; true by default. */
  readonly timeService?: boolean;
  /** How many records the ring holds: once it is full, each record written overwrites the oldest. */
  readonly capacity?: number;
  /** Whether the firmware has the storage service, through which the phone retrieves its records; true by default. */
  readonly storageService?: boolean;
  /** The microphone's gain, from 0 to 8, as the official app may have left it; the firmware's default, 6, otherwise. */
  readonly micGain?: number;
}

type Listener = (value: Uint8Array) => void;

/** A transfer of records to the phone, which the Device sends piece by piece. */
interface Transfer {
  /** The sequence number of the first record it sends. */
  readonly start: number;
  readonly bytes: Uint8Array;
  sent: number;
  /** The sequence number after the last record it sends. */
  readonly end: number;
}

/** A Device as the phone sees it over Bluetooth, at the level of advertisements and characteristics. */
export class FakeDevice {
  readonly id: string;
  readonly name: string;
  readonly rssi: number;
  private batteryLevel: number;
  private readonly mtu: number;
  private readonly lossEvery: number | null;
  private readonly custody: boolean;
  private readonly timeService: boolean;
  private readonly storageService: boolean;
  private readonly capacity: number;
  /** When the Device last started, in milliseconds since the Unix epoch. */
  private startedAt: number;
  /** The Device's clock: the time it showed when the world's time was `at`; null while it is not set. */
  private clock: { time: number; at: number } | null;
  /** The time last written to the Device, in seconds, which it sets its clock to again when it starts. */
  private keptTime: number | null;
  /** The records the Device overwrote because the ring was full, since the ring began (dropped_packets in sd_card.c). */
  private dropped = 0;
  private gain: number;
  private readonly vibrated: number[] = [];
  private readonly clockWrites: number[] = [];
  /** Tells the phone's Bluetooth that the Device advertises again, so that a connection it waits to make can be made. */
  private readonly onAdvertising: () => void;
  /** The time of the world, which the Device's clock keeps, in milliseconds since the Unix epoch. */
  private readonly now: () => number;
  private switchedOn = true;
  private inRange = true;
  private batteryReadWillFail = false;
  private connectionWillFail = false;
  private micGainWritesToFail = 0;
  /** The firmware numbers every audio notification, on 16 bits that wrap around. */
  private nextPacketId = 0;
  /** The phone connected to the Device. The firmware accepts one connection (CONFIG_BT_MAX_CONN=1). */
  private central: { onDisconnected: () => void } | null = null;
  private readonly subscribers = new Map<string, Set<Listener>>();
  /**
   * The records the Device keeps, by sequence number: those from `readSeq` on are the phone's to retrieve, and the
   * phone moves `readSeq` on once it has kept them.
   */
  private readonly ring = { id: nextRingId(), records: new Map<number, Uint8Array>(), readSeq: 0, writeSeq: 0 };
  /** The frames of the record being filled, and when the last of them came. */
  private packed = { bytes: new Uint8Array(RECORD_FRAMES_BYTES), length: 0, lastFrameAt: 0 };
  private transfer: Transfer | null = null;
  /** The record before which transfers stall, or null while they do not. */
  private stallAt: number | null = null;
  private advanceWillBeLost = false;
  private ready = true;
  private readonly readsReceived: { start: number; count: number }[] = [];

  constructor(
    options: FakeDeviceOptions = {},
    onAdvertising: () => void = () => undefined,
    now: () => number = Date.now,
  ) {
    this.id = fakeAddress();
    this.name = options.name ?? 'Omi';
    this.rssi = options.rssi ?? -60;
    this.batteryLevel = options.batteryLevel ?? 80;
    this.mtu = options.mtu ?? 512;
    this.lossEvery = options.lossEvery ?? null;
    this.custody = options.custody ?? true;
    this.timeService = options.timeService ?? true;
    this.storageService = options.storageService ?? true;
    this.capacity = options.capacity ?? RING_CAPACITY;
    this.gain = options.micGain ?? DEFAULT_MIC_GAIN;
    this.onAdvertising = onAdvertising;
    this.now = now;
    this.startedAt = now();
    this.clock = (options.clockSet ?? true) ? { time: now() + (options.clockAheadMs ?? 0), at: now() } : null;
    this.keptTime = this.clock ? Math.floor(this.clock.time / 1000) : null;
  }

  /** The microphone's gain, from 0 to 8. */
  get micGain(): number {
    return this.gain;
  }

  /** Something other than this app sets the microphone's gain: the official app, or an update of the firmware. */
  setMicGain(level: number): void {
    this.gain = Math.min(level, MAX_MIC_GAIN);
  }

  /** How long each vibration the phone asked for lasted, in milliseconds, oldest first. */
  get vibrations(): readonly number[] {
    return this.vibrated;
  }

  /** The wearer taps the Device's button once, or twice in a row. */
  tapButton(taps: 'single' | 'double'): void {
    for (const event of [BUTTON_EVENT[taps], BUTTON_EVENT.release]) {
      const value = new DataView(new ArrayBuffer(8));
      value.setInt32(0, event, true);
      this.notify(BUTTON_SERVICE, BUTTON_STATE, new Uint8Array(value.buffer));
    }
  }

  /** The times the phone wrote to the Device's clock, in seconds since the Unix epoch, oldest first. */
  get clockTimesWritten(): readonly number[] {
    return this.clockWrites;
  }

  /** The time of the Device's clock, in milliseconds since the Unix epoch, or null while it is not set. */
  private clockTime(at: number): number | null {
    return this.clock ? this.clock.time + (at - this.clock.at) : null;
  }

  /**
   * What a scan hears: nothing while the Device is off, out of the phone's range, or connected, since it then stops
   * advertising.
   */
  advertisement(): Advertisement | null {
    if (!this.advertising()) return null;
    return {
      id: this.id,
      name: this.name,
      rssi: this.rssi,
      serviceUuids: [OMI_AUDIO_SERVICE, DEVICE_INFORMATION_SERVICE],
    };
  }

  /** Accepts the phone's connection. The returned function ends it from the phone's side. */
  acceptConnection(onDisconnected: () => void): () => void {
    if (!this.switchedOn) throw new Error('The Device does not answer');
    if (!this.inRange) throw new Error('The Device is out of range');
    if (this.central) throw new Error('The Device is already connected to a phone');
    if (this.connectionWillFail) {
      this.connectionWillFail = false;
      throw new Error('GATT error 133');
    }
    const central = { onDisconnected };
    this.central = central;
    return () => {
      if (this.central !== central) return;
      this.central = null;
      this.subscribers.clear();
      this.transfer = null;
      this.advertiseIfFree();
    };
  }

  /** Switched off, the Device loses the record it was filling, unless it has written it already. */
  switchOff(): void {
    this.flushIfIdle();
    this.packed = { bytes: new Uint8Array(RECORD_FRAMES_BYTES), length: 0, lastFrameAt: 0 };
    this.switchedOn = false;
    this.ready = true;
    this.dropConnection();
  }

  /**
   * Switched on after it was off, the Device starts again: it counts its time since it started afresh, and sets its
   * clock to the time last written to it, which is behind by as long as it ran since.
   */
  switchOn(): void {
    if (!this.switchedOn) {
      this.startedAt = this.now();
      this.clock = this.keptTime === null ? null : { time: this.keptTime * 1000, at: this.now() };
    }
    this.switchedOn = true;
    this.advertiseIfFree();
  }

  /** The wearer walks away from the phone: the link drops, and the phone no longer hears the Device. */
  goOutOfRange(): void {
    this.inRange = false;
    this.dropConnection();
  }

  comeBackInRange(): void {
    this.inRange = true;
    this.advertiseIfFree();
  }

  /** The phone's end of the link went away, as when the phone turns Bluetooth off. */
  linkLost(): void {
    this.dropConnection();
  }

  setBatteryLevel(level: number): void {
    this.batteryLevel = level;
    this.notify(BATTERY_SERVICE, BATTERY_LEVEL, Uint8Array.of(level));
  }

  /**
   * The Device hears one encoded frame. It sends it to the phone subscribed to the audio characteristic, as the
   * firmware's pusher does: each notification starts with the packet number (2 bytes, little-endian) and the
   * fragment's index within the frame, and a frame longer than the MTU allows is split across several notifications.
   * While no phone is subscribed, it keeps the frame in its ring instead.
   */
  hear(frame: Uint8Array): void {
    if (frame.length > MAX_FRAME_BYTES) throw new Error(`The firmware drops frames over ${MAX_FRAME_BYTES} bytes`);
    if (!this.switchedOn) return;
    this.flushIfIdle();
    if (!this.subscribers.get(`${OMI_AUDIO_SERVICE}/${AUDIO_DATA}`)?.size) {
      this.keep(frame);
      return;
    }
    const fragmentSize = this.mtu - NOTIFICATION_OVERHEAD;
    for (let offset = 0, index = 0; offset < frame.length; offset += fragmentSize, index++) {
      const id = this.nextPacketId;
      this.nextPacketId = (id + 1) & 0xffff;
      if (this.lossEvery !== null && id % this.lossEvery === this.lossEvery - 1) continue;
      const fragment = frame.subarray(offset, offset + fragmentSize);
      this.notify(OMI_AUDIO_SERVICE, AUDIO_DATA, Uint8Array.of(id & 0xff, id >> 8, index, ...fragment));
    }
  }

  /** The next connection fails, as Android connections sometimes do with a generic GATT error (133). */
  failNextConnection(): void {
    this.connectionWillFail = true;
  }

  /** The next read of the battery level fails, as Android reads sometimes do with a generic GATT error (133). */
  failNextBatteryRead(): void {
    this.batteryReadWillFail = true;
  }

  /** The next `count` writes of the microphone's gain fail, as Android writes sometimes do with a GATT error (133). */
  failMicGainWrites(count: number): void {
    this.micGainWritesToFail = count;
  }

  /** Transfers stall before they send the record `seq`, until `resumeTransfer`. */
  stallTransferAt(seq: number): void {
    this.stallAt = seq;
  }

  resumeTransfer(): void {
    this.stallAt = null;
    this.sendTransfer();
  }

  /** Whether the Device is sending records to the phone, or stalled while it does. */
  get transferring(): boolean {
    return this.transfer !== null;
  }

  /**
   * The Device answers INFO with status 9 (STORAGE_NOT_READY) until `becomeReady`, or until it is switched off, as a
   * Device did at each connection after a disconnection in the middle of a transfer, until it restarted (#41). The
   * firmware answers so once it has waited 5 s for its SD card; the fake answers at once.
   */
  answerNotReady(): void {
    this.ready = false;
  }

  becomeReady(): void {
    this.ready = true;
  }

  /** The next ADVANCE never reaches the Device, as when the link fails as the phone sends it. */
  loseNextAdvance(): void {
    this.advanceWillBeLost = true;
  }

  /** The records the Device keeps and the phone has not acknowledged. */
  get recordsKept(): number {
    this.flushIfIdle();
    return this.ring.writeSeq - this.ring.readSeq;
  }

  /** The records the Device overwrote because its ring was full, which the phone never got. */
  get droppedRecords(): number {
    this.flushIfIdle();
    return this.dropped;
  }

  /** The reads the phone asked for, in order. */
  get reads(): readonly { start: number; count: number }[] {
    return this.readsReceived;
  }

  /** A GATT read. Unknown characteristics fail, as they do on the real Device. */
  read(service: string, characteristic: string): Uint8Array {
    this.requireConnection();
    if (service === BATTERY_SERVICE && characteristic === BATTERY_LEVEL) {
      if (this.batteryReadWillFail) {
        this.batteryReadWillFail = false;
        throw new Error('GATT error 133');
      }
      return Uint8Array.of(this.batteryLevel);
    }
    if (this.timeService && service === TIME_SERVICE && characteristic === TIME_READ) {
      const time = new DataView(new ArrayBuffer(4));
      time.setUint32(0, Math.floor((this.clockTime(this.now()) ?? 0) / 1000), true);
      return new Uint8Array(time.buffer);
    }
    if (service === SETTINGS_SERVICE && characteristic === MIC_GAIN) return Uint8Array.of(this.gain);
    throw new Error(`The Device has no readable characteristic ${characteristic} in service ${service}`);
  }

  /**
   * A GATT write with response, which the storage service's control characteristic, the time sync service and the
   * microphone's gain take.
   */
  write(service: string, characteristic: string, value: Uint8Array): void {
    this.requireConnection();
    if (service === SETTINGS_SERVICE && characteristic === MIC_GAIN) {
      if (value.length !== 1) throw new Error('GATT error 13: invalid attribute value length');
      if (this.micGainWritesToFail > 0) {
        this.micGainWritesToFail -= 1;
        throw new Error('GATT error 133');
      }
      this.gain = Math.min(value[0] ?? 0, MAX_MIC_GAIN);
      return;
    }
    if (service === HAPTIC_SERVICE && characteristic === HAPTIC) {
      if (value.length < 1) throw new Error('GATT error 13: invalid attribute value length');
      const vibration = VIBRATION_MS[value[0] ?? 0];
      if (vibration !== undefined) this.vibrated.push(vibration);
      return;
    }
    if (this.timeService && service === TIME_SERVICE && characteristic === TIME_WRITE) {
      if (value.length !== 4) throw new Error('GATT error 13: invalid attribute value length');
      // The record written a second after the last frame took the clock's time then.
      this.flushIfIdle();
      const time = new DataView(value.buffer, value.byteOffset, value.byteLength).getUint32(0, true);
      this.clockWrites.push(time);
      this.clock = { time: time * 1000, at: this.now() };
      this.keptTime = time;
      return;
    }
    if (!this.storageService || service !== STORAGE_SERVICE || characteristic !== STORAGE_CONTROL) {
      throw new Error(`The Device has no writable characteristic ${characteristic} in service ${service}`);
    }
    this.flushIfIdle();
    const command = new DataView(value.buffer, value.byteOffset, value.byteLength);
    const [opcode] = value;
    if (opcode === COMMAND.info) {
      if (this.ready) this.sendInfo();
      else this.acknowledge(STATUS.notReady);
    } else if (opcode === COMMAND.read && (value.length === 9 || value.length === 13)) {
      this.startTransfer(Number(command.getBigUint64(1)), value.length === 13 ? command.getUint32(9) : 0);
    } else if (opcode === COMMAND.advance && value.length === 9) this.advance(Number(command.getBigUint64(1)), null);
    else if (opcode === COMMAND.advanceInRing && value.length === 17 && this.custody) {
      this.advance(Number(command.getBigUint64(9)), command.getBigUint64(1));
    } else if (opcode === COMMAND.clear) this.clear();
    else if (opcode === COMMAND.stop) this.transfer = null;
    else this.acknowledge(STATUS.invalid);
  }

  /** Turns on notifications for a characteristic that supports them. */
  subscribe(service: string, characteristic: string, onValue: Listener): () => void {
    this.requireConnection();
    const notifies =
      (service === BATTERY_SERVICE && characteristic === BATTERY_LEVEL) ||
      (service === OMI_AUDIO_SERVICE && characteristic === AUDIO_DATA) ||
      (service === BUTTON_SERVICE && characteristic === BUTTON_STATE) ||
      (this.storageService && service === STORAGE_SERVICE && characteristic === STORAGE_CONTROL);
    if (!notifies) {
      throw new Error(`The Device cannot notify characteristic ${characteristic} in service ${service}`);
    }
    const key = `${service}/${characteristic}`;
    const listeners = this.subscribers.get(key) ?? new Set<Listener>();
    listeners.add(onValue);
    this.subscribers.set(key, listeners);
    return () => {
      listeners.delete(onValue);
    };
  }

  /**
   * Packs the frame into the record being filled, as omi_live_pack_frame does: a frame that does not fit writes the
   * record and starts the next, and a record that the frame fills exactly is written at once. A record's last byte
   * stays zero, which ends its frames. A frame writes at most one record.
   */
  private keep(frame: Uint8Array): void {
    const entry = 1 + frame.length;
    const limit = RECORD_FRAMES_BYTES - 1;
    let wrote = false;
    if (this.packed.length + entry > limit && this.packed.length > 0) {
      this.writeRecord(this.now());
      wrote = true;
    }
    this.packed.bytes[this.packed.length] = frame.length;
    this.packed.bytes.set(frame, this.packed.length + 1);
    this.packed.length += entry;
    this.packed.lastFrameAt = this.now();
    if (this.packed.length === limit && !wrote) this.writeRecord(this.now());
  }

  /**
   * Writes the record being filled, stamped with the time of the Device's clock in seconds; while the clock is not
   * set, with the seconds since the Device started, flagged so (omi_record_timestamp in custody.h). Once the ring is
   * full, the record overwrites the oldest, which the phone never gets (commit_ring_state's callers in sd_card.c).
   */
  private writeRecord(at: number): void {
    const record = new Uint8Array(RECORD_BYTES);
    const clockTime = this.clockTime(at);
    const seconds = clockTime === null ? null : Math.floor(clockTime / 1000);
    const time =
      seconds !== null && seconds >= MIN_CLOCK_TIME ? seconds : SINCE_START + Math.floor((at - this.startedAt) / 1000);
    new DataView(record.buffer).setUint32(0, time);
    record.set(this.packed.bytes.subarray(0, this.packed.length), 4);
    const { ring } = this;
    ring.records.set(ring.writeSeq, record);
    ring.writeSeq += 1;
    if (ring.writeSeq - ring.readSeq > this.capacity) {
      ring.records.delete(ring.readSeq);
      ring.readSeq += 1;
      this.dropped += 1;
    }
    this.packed = { bytes: new Uint8Array(RECORD_FRAMES_BYTES), length: 0, lastFrameAt: 0 };
  }

  /** The Device checks often whether a second has passed since the last frame; the fake checks when it is asked. */
  private flushIfIdle(): void {
    const { length, lastFrameAt } = this.packed;
    if (length > 0 && this.now() - lastFrameAt >= IDLE_FLUSH_MS) this.writeRecord(lastFrameAt + IDLE_FLUSH_MS);
  }

  private sendInfo(): void {
    const info = new DataView(new ArrayBuffer(this.custody ? 41 : 31));
    info.setUint8(0, NOTICE.info);
    info.setBigUint64(1, BigInt(this.ring.readSeq));
    info.setBigUint64(9, BigInt(this.ring.writeSeq));
    info.setUint32(17, this.capacity);
    info.setBigUint64(21, BigInt(this.dropped));
    info.setUint16(29, RECORD_BYTES);
    if (this.custody) {
      info.setUint8(31, CAPABILITIES);
      info.setUint8(32, PROTOCOL_VERSION);
      info.setBigUint64(33, this.ring.id);
    }
    this.notifyControl(new Uint8Array(info.buffer));
  }

  /** Sends the records from `start` on, `count` of them or up to the last one when 0 or more than there are. */
  private startTransfer(start: number, count: number): void {
    this.readsReceived.push({ start, count });
    if (this.transfer) {
      // As the firmware does (storage.c): during a transfer, the Device is not ready for another.
      this.acknowledge(STATUS.notReady);
      return;
    }
    const { readSeq, writeSeq, records } = this.ring;
    if (start < readSeq || start > writeSeq) {
      this.acknowledge(STATUS.outOfRange);
      return;
    }
    const sent = count === 0 || count > writeSeq - start ? writeSeq - start : count;
    const bytes = new Uint8Array(sent * RECORD_BYTES);
    for (let index = 0; index < sent; index++) {
      bytes.set(records.get(start + index) ?? new Uint8Array(RECORD_BYTES), index * RECORD_BYTES);
    }
    const begin = new DataView(new ArrayBuffer(13));
    begin.setUint8(0, NOTICE.readBegin);
    begin.setBigUint64(1, BigInt(start));
    begin.setUint32(9, sent);
    this.notifyControl(new Uint8Array(begin.buffer));
    this.transfer = { start, bytes, sent: 0, end: start + sent };
    this.sendTransfer();
  }

  /**
   * Sends what is left of the transfer, in pieces as large as the MTU allows, then says it is done. Without custody,
   * the Device frees each record once it has sent it.
   */
  private sendTransfer(): void {
    const transfer = this.transfer;
    if (!transfer) return;
    const piece = this.mtu - DATA_OVERHEAD;
    while (transfer.sent < transfer.bytes.length) {
      if (this.stallAt !== null && transfer.sent >= (this.stallAt - transfer.start) * RECORD_BYTES) return;
      const data = transfer.bytes.subarray(transfer.sent, transfer.sent + piece);
      this.notifyControl(Uint8Array.of(NOTICE.data, ...data));
      transfer.sent += data.length;
      if (!this.custody) this.free(transfer.start + Math.floor(transfer.sent / RECORD_BYTES));
    }
    this.transfer = null;
    const done = new DataView(new ArrayBuffer(10));
    done.setUint8(0, NOTICE.done);
    done.setUint8(1, STATUS.ok);
    done.setBigUint64(2, BigInt(transfer.end));
    this.notifyControl(new Uint8Array(done.buffer));
  }

  /**
   * The phone has kept the records before `seq`: the Device frees them (omi_advance_eval). With the ring's identifier,
   * it refuses if the ring is another one since. Without custody, it refuses to free records it no longer keeps.
   */
  private advance(seq: number, ringId: bigint | null): void {
    if (this.advanceWillBeLost) {
      this.advanceWillBeLost = false;
      return;
    }
    const { ring } = this;
    if (ringId !== null && ringId !== ring.id) {
      this.acknowledge(STATUS.otherRing);
      return;
    }
    if (seq > ring.writeSeq || (!this.custody && seq <= ring.readSeq)) {
      this.acknowledge(STATUS.outOfRange);
      return;
    }
    this.free(seq);
    this.acknowledge(STATUS.ok);
  }

  /** Frees the records before `seq`. */
  private free(seq: number): void {
    const { ring } = this;
    for (; ring.readSeq < seq; ring.readSeq++) ring.records.delete(ring.readSeq);
  }

  /** Erases every record, and starts a ring with a new identifier (clear_ring_internal). */
  private clear(): void {
    this.transfer = null;
    this.ring.records.clear();
    this.ring.readSeq = 0;
    this.ring.writeSeq = 0;
    this.ring.id = nextRingId();
    this.dropped = 0;
    this.acknowledge(STATUS.ok);
  }

  private acknowledge(status: number): void {
    this.notifyControl(Uint8Array.of(NOTICE.ack, status));
  }

  private notifyControl(value: Uint8Array): void {
    this.notify(STORAGE_SERVICE, STORAGE_CONTROL, value);
  }

  private requireConnection(): void {
    if (!this.central) throw new Error('The Device is not connected');
  }

  private notify(service: string, characteristic: string, value: Uint8Array): void {
    for (const listener of this.subscribers.get(`${service}/${characteristic}`) ?? []) {
      queueMicrotask(() => listener(value));
    }
  }

  private advertising(): boolean {
    return this.switchedOn && this.inRange && !this.central;
  }

  /** The firmware advertises again as soon as it is on and free; the phone hears it when in range. */
  private advertiseIfFree(): void {
    if (this.advertising()) queueMicrotask(this.onAdvertising);
  }

  /** The link drops: a transfer under way stops, and the records it sent remain the phone's to acknowledge. */
  private dropConnection(): void {
    const central = this.central;
    this.central = null;
    this.subscribers.clear();
    this.transfer = null;
    if (central) queueMicrotask(central.onDisconnected);
    this.advertiseIfFree();
  }
}

let nextAddress = 1;

/** A unique Bluetooth address for a fake peripheral. */
export function fakeAddress(): string {
  const n = nextAddress++;
  return `C0:FF:EE:00:00:${n.toString(16).padStart(2, '0').toUpperCase()}`;
}

let ringCount = 0n;

/** The firmware draws a ring's identifier at random; the fakes number them, which is as unique. */
function nextRingId(): bigint {
  ringCount += 1n;
  return 0x5eed_0000_0000_0000n + ringCount;
}
