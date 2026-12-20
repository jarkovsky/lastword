import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withDuration } from '../dist/client/webm.js';

/** The start of a film as a browser records it: its header, a segment of unknown size, its information, and a cluster. */
const film = ({ segmentSize = [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff], info = [] } = {}) =>
  new Uint8Array([
    ...[0x1a, 0x45, 0xdf, 0xa3, 0x84, 0x42, 0x82, 0x81, 0x77],
    ...[0x18, 0x53, 0x80, 0x67, ...segmentSize],
    ...[0x15, 0x49, 0xa9, 0x66, 0x80 | (info.length + 13)],
    ...[0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40],
    ...[0x4d, 0x80, 0x83, 0x43, 0x68, 0x72],
    ...info,
    ...[0x1f, 0x43, 0xb6, 0x75, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xe7, 0x81, 0x00],
  ]);

test('a film is given its length, at the end of its information, in its own time scale', () => {
  const before = film();
  const after = withDuration(before, 2500);
  assert.equal(after.length, before.length + 11);
  // The information grew by the new element; what comes before and after it is unchanged.
  assert.deepEqual([...after.subarray(0, 26)], [...before.subarray(0, 26)].map((byte, at) => (at === 25 ? 0x80 | (13 + 11) : byte)));
  assert.deepEqual([...after.subarray(26, 39)], [...before.subarray(26, 39)]);
  assert.deepEqual([...after.subarray(39, 42)], [0x44, 0x89, 0x88]);
  // The scale is a millisecond, so the length is in milliseconds.
  assert.equal(new DataView(after.buffer).getFloat64(42), 2500);
  assert.deepEqual([...after.subarray(50)], [...before.subarray(39)]);
});

test('a film laid out in another way, or that has its length, is left as it is', () => {
  const known = film({ segmentSize: [0x88, 0, 0, 0, 0, 0, 0, 0x10, 0] });
  assert.equal(withDuration(known, 2500), known);
  const timed = film({ info: [0x44, 0x89, 0x84, 0x45, 0x1c, 0x40, 0x00] });
  assert.equal(withDuration(timed, 2500), timed);
  const notFilm = new Uint8Array([1, 2, 3, 4]);
  assert.equal(withDuration(notFilm, 2500), notFilm);
  const cut = film().subarray(0, 30);
  assert.equal(withDuration(cut, 2500), cut);
});
