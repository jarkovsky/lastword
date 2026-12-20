import assert from 'node:assert/strict';
import { test } from 'node:test';
import { elementAt, motionOf, movementOf } from '../dist/client/motion.js';

// What moved on a noted element while a clip ran, as the page turns what the browser reported into numbers for the agent.

/** A transition as the browser reports it: its timing and keyframes as `getTiming` and `getKeyframes` give them. */
const seen = (extra = {}) => ({
  kind: 'transition',
  property: 'transform',
  element: 'noted',
  timing: { duration: 180, delay: 20, endDelay: 0, easing: 'cubic-bezier(0.2, 0, 0, 1)', iterations: 1, direction: 'normal', fill: 'backwards' },
  keyframes: [
    { offset: null, computedOffset: 0, easing: 'linear', composite: 'auto', transform: 'translateY(0px)' },
    { offset: null, computedOffset: 1, easing: 'linear', composite: 'auto', transform: 'translateY(6px)' },
  ],
  startedAt: 1250,
  ...extra,
});

test('a transition is handed over with its timing, its keyframes and when it started on the clip’s clock', () => {
  assert.deepEqual(movementOf(seen(), 1000), {
    kind: 'transition',
    property: 'transform',
    element: 'noted',
    duration: 180,
    delay: 20,
    easing: 'cubic-bezier(0.2, 0, 0, 1)',
    iterations: 1,
    keyframes: [
      { offset: 0, values: { transform: 'translateY(0px)' } },
      { offset: 1, values: { transform: 'translateY(6px)' } },
    ],
    startedAt: 0.25,
  });
  // One that was running before the recording began started before the clip did.
  assert.equal(movementOf(seen({ startedAt: 400 }), 1000).startedAt, -0.6);
});

test('an endless animation says so, and what is long or many is cut and counted', () => {
  const frames = Array.from({ length: 9 }, (_, index) => ({ computedOffset: index / 8, easing: 'ease-in', opacity: String(index / 8), color: 'red', a: '1', b: '2', c: '3', d: '4', e: '5' }));
  const moved = movementOf(seen({ kind: 'animation', name: 'pulse'.repeat(40), property: undefined, timing: { duration: 1400, delay: 0, easing: 'ease-in-out', iterations: Infinity, direction: 'alternate' }, keyframes: frames }), 0);
  assert.equal(moved.iterations, 'infinite');
  assert.equal(moved.direction, 'alternate');
  assert.equal(moved.name.length, 80);
  assert.ok(moved.name.endsWith('…'));
  assert.equal(moved.keyframes.length, 6);
  assert.equal(moved.keyframesLeftOut, 3);
  assert.deepEqual(Object.keys(moved.keyframes[2].values), ['opacity', 'color', 'a', 'b', 'c', 'd']);
  assert.equal(moved.keyframes[2].easing, 'ease-in');
  // A duration a script left to the browser is no number: it counts as none.
  assert.equal(movementOf(seen({ kind: 'script', timing: { duration: 'auto' } }), 0).duration, 0);
});

test('what moved is put in the order it started, as many as are kept, and the rest counted', () => {
  assert.equal(motionOf([], 0), undefined);
  const many = Array.from({ length: 15 }, (_, index) => seen({ element: `src/App.tsx:${index + 1}:3`, startedAt: 2000 - index * 100 }));
  const motion = motionOf(many, 0);
  assert.equal(motion.movements.length, 12);
  assert.equal(motion.leftOut, 3);
  assert.equal(motion.movements[0].element, 'src/App.tsx:15:3');
  assert.ok(motion.movements.every((one, index) => index === 0 || one.startedAt >= motion.movements[index - 1].startedAt));
});

test('where the element stood in a picture is what the last frame drawn by then showed', () => {
  const row = (t, y) => ({ t, x: 10, y, width: 200, height: 40, opacity: 1, transform: 'none' });
  const rows = [row(100, 50), row(116.7, 90), row(133.4, 50)];
  assert.deepEqual(elementAt(rows, 120), { x: 10, y: 90, width: 200, height: 40, opacity: 1, transform: 'none' });
  assert.equal(elementAt(rows, 133.4).y, 50);
  assert.equal(elementAt(rows, 1000).y, 50);
  // A picture taken before the first frame was read shows the element as it was then.
  assert.equal(elementAt(rows, 10).y, 50);
  assert.equal(elementAt([], 10), undefined);
});
