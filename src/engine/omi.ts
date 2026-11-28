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

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const whole = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    whole.set(part, offset);
    offset += part.length;
  }
  return whole;
}
