/** Unsigned 16-bit numbers, big-endian as MP4 stores them; negative ones in two's complement. */
export function uint16(...values: readonly number[]): Uint8Array {
  const view = new DataView(new ArrayBuffer(2 * values.length));
  values.forEach((value, index) => view.setUint16(2 * index, value & 0xffff));
  return new Uint8Array(view.buffer);
}

/** Unsigned 32-bit numbers, big-endian as MP4 stores them; negative ones in two's complement. */
export function uint32(...values: readonly number[]): Uint8Array {
  return uint32List(values);
}

/** The same, from a list of any length: spread into arguments, a long list would overflow the call stack. */
export function uint32List(values: readonly number[]): Uint8Array {
  const view = new DataView(new ArrayBuffer(4 * values.length));
  values.forEach((value, index) => view.setUint32(4 * index, value >>> 0));
  return new Uint8Array(view.buffer);
}

export function concat(parts: readonly Uint8Array[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}
