import type { Advertisement } from './device-link';

// The Omi protocol as the official app speaks it (BasedHardware/omi at 799aa28,
// app/lib/services/devices/models.dart).

/** The Omi audio service. Every Device advertises it, which is how the official app recognizes one. */
export const OMI_SERVICE = '19b10000-e8f2-537e-4f6c-d104768a1214';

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
