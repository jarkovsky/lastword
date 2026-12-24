import assert from 'node:assert/strict';
import { test } from 'node:test';
import { difference, flashed, pickFrames } from '../dist/client/frames.js';

// The signatures a recorder makes are small grey pictures. These are rows of 200 points.
const flat = (grey) => Array.from({ length: 200 }, () => grey);
/** Fifty samples, ten seconds at five a second, each made by `at` from its number. */
const samples = (at) => Array.from({ length: 50 }, (_, index) => at(index));

test('a page that stood still is two pictures: how it was at the start and at the end', () => {
  assert.deepEqual(pickFrames(samples(() => flat(120)), 8), [0, 49]);
  // What squeezing a video leaves, and a pointer that moves, are no change.
  const noisy = samples((index) => flat(120).map((grey, point) => grey + ((index * 7 + point) % 9) - 4 + (point === index ? 120 : 0)));
  assert.deepEqual(pickFrames(noisy, 8), [0, 49]);
  assert.equal(difference(flat(120), flat(130)), 0);
});

test('one sudden change is kept at the moment it happened, however long the page stands after it', () => {
  assert.deepEqual(pickFrames(samples((index) => flat(index < 23 ? 120 : 250)), 8), [0, 23, 49]);
  // A small part of the page that changes, such as the words on a button, is a change too.
  const label = samples((index) => flat(120).map((grey, point) => (index >= 31 && point < 6 ? 255 : grey)));
  assert.deepEqual(pickFrames(label, 8), [0, 31, 49]);
});

test('a flash and a jump that goes back are kept with the moment each began and ended', () => {
  assert.deepEqual(pickFrames(samples((index) => flat(index === 20 ? 250 : 120)), 8), [0, 20, 21, 49]);
  // A button that moves the row while it is held, from the second to the fourth second.
  assert.deepEqual(pickFrames(samples((index) => flat(index >= 10 && index < 20 ? 250 : 120)), 8), [0, 10, 20, 49]);
});

test('steady motion is shown by pictures spread over it, no more than are asked for', () => {
  // A block that moves one point at each sample, all the way through.
  const moving = samples((index) => flat(0).map((_, point) => (point >= index * 3 && point < index * 3 + 40 ? 250 : 0)));
  const picked = pickFrames(moving, 8);
  assert.equal(picked.length, 8);
  assert.deepEqual([picked[0], picked[7]], [0, 49]);
  const gaps = picked.slice(1).map((index, at) => index - picked[at]);
  assert.ok(Math.max(...gaps) - Math.min(...gaps) <= 1, `evenly spread: ${picked}`);
  assert.equal(pickFrames(moving, 3).length, 3);
});

test('a flicker is kept as the pictures on both sides of each change, from its start', () => {
  const picked = pickFrames(samples((index) => flat(index % 2 ? 250 : 120)), 8);
  assert.deepEqual(picked, [0, 1, 2, 3, 4, 5, 6, 49]);
});

test('a recording of one or two samples is kept whole', () => {
  assert.deepEqual(pickFrames([], 8), []);
  assert.deepEqual(pickFrames([flat(1)], 8), [0]);
  assert.deepEqual(pickFrames([flat(1), flat(1)], 8), [0, 1]);
});

test('a frame that shows something for itself alone is a flash, and a thing that moves on is not', () => {
  // A bar of dark points that moves along a row one point a frame: each frame differs from the one before, and nothing comes back.
  const bar = (from) => flat(240).map((grey, point) => (point >= from && point < from + 20 ? 30 : grey));
  assert.equal(flashed(bar(10), bar(11), bar(12)), false);
  assert.equal(flashed(bar(10), bar(30), bar(50)), false);
  // A square that goes dark for one frame while the bar moves on beside it.
  const square = (frame, dark) => frame.map((grey, point) => (dark && point >= 150 && point < 180 ? 0 : grey));
  assert.equal(flashed(square(bar(10), false), square(bar(11), true), square(bar(12), false)), true);
  // One that stays dark is a change, not a flash; so is one point of noise.
  assert.equal(flashed(square(bar(10), false), square(bar(11), true), square(bar(12), true)), false);
  assert.equal(flashed(flat(240), flat(240).map((grey, point) => (point === 3 ? 0 : grey)), flat(240)), false);
});

test('a flash in the middle of a movement is kept, with the sample that shows it gone', () => {
  // A block that creeps along the row the whole time, and a square elsewhere that is dark in one sample only.
  const moving = samples((index) =>
    flat(240).map((grey, point) => (point >= index * 2 && point < index * 2 + 12 ? 30 : point >= 170 && point < 190 && index === 27 ? 0 : grey)),
  );
  // Chosen by how unlike they are alone, the movement outweighs the flash; held as the flash the recorder saw, it is kept.
  assert.ok(!pickFrames(moving, 8).includes(27), `${pickFrames(moving, 8)}`);
  const picked = pickFrames(moving, 8, [27]);
  assert.equal(picked.length, 8);
  assert.ok(picked.includes(27) && picked.includes(28), `the flash and the sample after it: ${picked}`);
  assert.deepEqual([picked[0], picked[7]], [0, 49]);
});
