import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agentStatus, statusLine, turnsOf, waitLine, waits } from '../dist/client/status.js';

// What the agent's card says while the dev server's own agent does one note after another.
const ready = { connected: false, waiting: false, own: { enabled: true, available: true, running: false } };
const working = { ...ready, own: { ...ready.own, running: true } };
const note = (words, status, more = {}) => ({ id: words, kind: 'note', page: '/', target: { tag: 'h1', callers: [] }, before: 'Welcome', after: '', note: words, status, ...more });
const said = ({ edits, agent = working }) => {
  const { on, next } = turnsOf({ agent, edits });
  return [on, waitLine(next)];
};

test('the card says which note the agent is at and which wait, as it is now', () => {
  const [title, lead, cards, foot] = ['Larger title', 'Warmer lead', 'Cards side by side', 'A calmer end'];
  assert.deepEqual(said({ edits: [note(title, 'working'), note(lead, 'sent')] }), ['“Larger title”', '“Warmer lead” waits for its turn.']);
  // Sent while the agent was at the first, one after another.
  const all = [note(title, 'working'), note(lead, 'sent'), note(cards, 'sent')];
  assert.deepEqual(said({ edits: all }), ['“Larger title”', '“Warmer lead” and “Cards side by side” wait for their turn.']);
  assert.deepEqual(said({ edits: [...all, note(foot, 'sent')] })[1], '“Warmer lead”, “Cards side by side” and “A calmer end” wait for their turn.');
  assert.deepEqual(said({ edits: [...all, note(foot, 'sent'), note('One more', 'sent')] })[1], '“Warmer lead”, “Cards side by side” and 2 more wait for their turn.');
  // One was taken back, and one that is to be put back goes first. A note is named by what was asked, not by "put it back".
  const back = note(foot, 'sent', { undo: true, note: undefined, thread: [{ by: 'person', text: foot, at: 0 }] });
  assert.deepEqual(said({ edits: [note(title, 'working'), note(lead, 'pending'), note(cards, 'sent'), back] }), ['“Larger title”', '“A calmer end” and “Cards side by side” wait for their turn.']);
  // The last, and none.
  assert.deepEqual(said({ edits: [note(title, 'landed'), note(lead, 'working')] }), ['“Warmer lead”', '']);
  assert.deepEqual(said({ edits: [note(lead, 'landed')], agent: ready }), [undefined, '']);
});

test('several texts that go together are not named, and an agent of the person has its own order', () => {
  const text = (after) => ({ ...note(after, 'working'), kind: 'text', after, note: undefined });
  assert.deepEqual(said({ edits: [text('Hello'), text('Goodbye'), note('Warmer lead', 'sent')] }), [undefined, '“Warmer lead” waits for its turn.']);
  assert.deepEqual(said({ edits: [text('Hello')] })[0], '“Hello”');
  assert.deepEqual(turnsOf({ agent: { connected: true, waiting: false }, edits: [note('Larger title', 'working')] }), { next: [] });
});

test('the agent is said to be at the note, with the step it takes for it', () => {
  const state = { agent: working, edits: [note('Larger title', 'working')], activity: [{ id: 1, at: 0, kind: 'step', text: 'Changing src/App.tsx' }] };
  assert.deepEqual(agentStatus(state, true), { state: 'busy', label: 'Changing src/App.tsx', short: 'Changing App.tsx', turns: { on: '“Larger title”', next: [] } });
});

test('a note that failed and left something in the code is one to decide on', () => {
  const failed = note('Larger title', 'failed');
  assert.deepEqual([waits(failed), statusLine(failed, ready)], [false, 'Could not be done']);
  const left = { ...failed, stopped: true };
  assert.deepEqual([waits(left), statusLine(left, ready)], [true, 'Could not be done. The code has some changes']);
});
