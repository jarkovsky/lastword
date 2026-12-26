import assert from 'node:assert/strict';
import { test } from 'node:test';
import { statusLine, waits } from '../dist/client/status.js';

const ready = { connected: false, waiting: false, own: { enabled: true, available: true, running: false } };
const note = (words, status, more = {}) => ({ id: words, kind: 'note', page: '/', target: { tag: 'h1', callers: [] }, before: 'Welcome', after: '', note: words, status, ...more });

test('a note that failed and left something in the code is one to decide on', () => {
  const failed = note('Larger title', 'failed');
  assert.deepEqual([waits(failed), statusLine(failed, ready)], [false, 'Could not be done']);
  const left = { ...failed, stopped: true };
  assert.deepEqual([waits(left), statusLine(left, ready)], [true, 'Could not be done. The code has some changes']);
});
