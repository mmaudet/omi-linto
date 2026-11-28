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
}

type Listener = (value: Uint8Array) => void;

/** A Device as the phone sees it over Bluetooth, at the level of advertisements and characteristics. */
export class FakeDevice {
  readonly id: string;
  readonly name: string;
  readonly rssi: number;
  private batteryLevel: number;
  private readonly mtu: number;
  private readonly lossEvery: number | null;
  /** Tells the phone's Bluetooth that the Device advertises again, so that a connection it waits to make can be made. */
  private readonly onAdvertising: () => void;
  private switchedOn = true;
  private inRange = true;
  private readWillFail = false;
  private connectionWillFail = false;
  /** The firmware numbers every audio notification, on 16 bits that wrap around. */
  private nextPacketId = 0;
  /** The phone connected to the Device. The firmware accepts one connection (CONFIG_BT_MAX_CONN=1). */
  private central: { onDisconnected: () => void } | null = null;
  private readonly subscribers = new Map<string, Set<Listener>>();

  constructor(options: FakeDeviceOptions = {}, onAdvertising: () => void = () => undefined) {
    this.id = fakeAddress();
    this.name = options.name ?? 'Omi';
    this.rssi = options.rssi ?? -60;
    this.batteryLevel = options.batteryLevel ?? 80;
    this.mtu = options.mtu ?? 512;
    this.lossEvery = options.lossEvery ?? null;
    this.onAdvertising = onAdvertising;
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
      this.advertiseIfFree();
    };
  }

  switchOff(): void {
    this.switchedOn = false;
    this.dropConnection();
  }

  switchOn(): void {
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
   * Sends one encoded frame to the phone that listens to the audio characteristic, as the firmware's pusher does:
   * each notification starts with the packet number (2 bytes, little-endian) and the fragment's index within the
   * frame, and a frame longer than the MTU allows is split across several notifications.
   */
  sendAudio(frame: Uint8Array): void {
    if (frame.length > MAX_FRAME_BYTES) throw new Error(`The firmware drops frames over ${MAX_FRAME_BYTES} bytes`);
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

  /** The next read fails, as Android reads sometimes do with a generic GATT error (133). */
  failNextRead(): void {
    this.readWillFail = true;
  }

  /** A GATT read. Unknown characteristics fail, as they do on the real Device. */
  read(service: string, characteristic: string): Uint8Array {
    this.requireConnection();
    if (this.readWillFail) {
      this.readWillFail = false;
      throw new Error('GATT error 133');
    }
    if (service === BATTERY_SERVICE && characteristic === BATTERY_LEVEL) {
      return Uint8Array.of(this.batteryLevel);
    }
    throw new Error(`The Device has no readable characteristic ${characteristic} in service ${service}`);
  }

  /** Turns on notifications for a characteristic that supports them. */
  subscribe(service: string, characteristic: string, onValue: Listener): () => void {
    this.requireConnection();
    const notifies =
      (service === BATTERY_SERVICE && characteristic === BATTERY_LEVEL) ||
      (service === OMI_AUDIO_SERVICE && characteristic === AUDIO_DATA);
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

  private dropConnection(): void {
    const central = this.central;
    this.central = null;
    this.subscribers.clear();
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
