/**
 * The length of a recorded film, written into it. A browser records WebM as it goes and never goes back to say
 * how long it was, so a player shows no length and cannot seek in it well. The length belongs in the segment's
 * information, as one more element at its end. A film laid out in any other way than the browser lays it out is
 * left as it is: it still plays.
 */

const EBML = 0x1a45dfa3;
const SEGMENT = 0x18538067;
const INFO = 0x1549a966;
const TIMECODE_SCALE = 0x2ad7b1;
const DURATION = 0x4489;

interface Read {
  value: number;
  length: number;
  /** Every bit of the value set: a size the writer did not know. */
  unknown: boolean;
}

/** A variable-length number: an element's id when `marker` is kept, its size when it is not. */
function vint(bytes: Uint8Array, at: number, marker: boolean): Read | null {
  const first = bytes[at];
  if (first === undefined || first === 0) return null;
  const length = Math.clz32(first) - 23;
  if (length > 8 || at + length > bytes.length) return null;
  let value = marker ? first : first & (0xff >> length);
  let unknown = value === 0xff >> length;
  for (let i = 1; i < length; i++) {
    value = value * 256 + bytes[at + i];
    unknown &&= bytes[at + i] === 0xff;
  }
  return { value, length, unknown };
}

/** A size in exactly `length` bytes, or null when it does not fit. */
function size(value: number, length: number): number[] | null {
  if (value >= 2 ** (7 * length) - 1) return null;
  const out: number[] = [];
  for (let i = length - 1, rest = value; i >= 0; i--, rest = Math.floor(rest / 256)) out[i] = rest % 256;
  out[0] |= 0x80 >> (length - 1);
  return out;
}

/** The film with its length in it, in milliseconds; the film as it was when that cannot be done for certain. */
export function withDuration(bytes: Uint8Array<ArrayBuffer>, ms: number): Uint8Array<ArrayBuffer> {
  const header = vint(bytes, 0, true);
  const headerSize = header && vint(bytes, header.length, false);
  if (!header || header.value !== EBML || !headerSize || headerSize.unknown) return bytes;
  let at = header.length + headerSize.length + headerSize.value;
  const segment = vint(bytes, at, true);
  const segmentSize = segment && vint(bytes, at + segment.length, false);
  // A segment of known size would have to grow too; the browser leaves it open.
  if (!segment || segment.value !== SEGMENT || !segmentSize?.unknown) return bytes;
  at += segment.length + segmentSize.length;
  const info = vint(bytes, at, true);
  const infoSize = info && vint(bytes, at + info.length, false);
  if (!info || info.value !== INFO || !infoSize || infoSize.unknown) return bytes;
  const start = at + info.length + infoSize.length;
  const end = start + infoSize.value;
  if (end > bytes.length) return bytes;
  let scale = 1_000_000;
  for (let child = start; child < end; ) {
    const id = vint(bytes, child, true);
    const length = id && vint(bytes, child + id.length, false);
    if (!id || !length || length.unknown) return bytes;
    const body = child + id.length + length.length;
    if (id.value === DURATION) return bytes;
    if (id.value === TIMECODE_SCALE) scale = bytes.subarray(body, body + length.value).reduce((sum, byte) => sum * 256 + byte, 0) || scale;
    child = body + length.value;
  }
  const duration = new Uint8Array(11);
  duration.set([0x44, 0x89, 0x88]);
  new DataView(duration.buffer).setFloat64(3, (ms * 1_000_000) / scale);
  const grown = size(infoSize.value + duration.length, infoSize.length) ?? size(infoSize.value + duration.length, 8);
  if (!grown) return bytes;
  const out = new Uint8Array(bytes.length + duration.length + grown.length - infoSize.length);
  out.set(bytes.subarray(0, at + info.length), 0);
  out.set(grown, at + info.length);
  out.set(bytes.subarray(start, end), at + info.length + grown.length);
  out.set(duration, end + grown.length - infoSize.length);
  out.set(bytes.subarray(end), end + grown.length - infoSize.length + duration.length);
  return out;
}
