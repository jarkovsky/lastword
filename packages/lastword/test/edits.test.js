import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Edits } from '../dist/client/edits.js';

const anEdit = (more = {}) => ({ id: 'one', kind: 'text', page: '/', before: 'Old', after: 'New', target: { callers: [], tag: 'p' }, reach: 0, status: 'pending', createdAt: 1, updatedAt: 1, ...more });
const aState = (...edits) => ({ edits, variations: [], agent: { connected: false, waiting: false }, activity: [] });

/** Edits over a hub that answers, or cannot be reached. */
function setUp(t) {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const calls = [];
  const said = [];
  const hub = { reached: true };
  const answers = (name) => async (...args) => {
    calls.push([name, ...args]);
    if (!hub.reached) throw new Error('unreachable');
    return {};
  };
  const api = { saveEdit: answers('save'), send: answers('send'), recall: answers('recall'), reject: answers('reject') };
  const edits = new Edits(api, { changed: () => undefined, notify: (message) => said.push(message) });
  const later = (ms) => t.mock.timers.tick(ms);
  return { edits, hub, calls, said, later };
}
const settled = () => new Promise((resolve) => setImmediate(resolve));

test('an edit that could not be saved stays, and is saved again once the hub is back', async (t) => {
  const { edits, hub, calls, said, later } = setUp(t);
  edits.receive(aState());
  hub.reached = false;
  edits.put(anEdit());
  edits.save(anEdit());
  await settled();
  assert.deepEqual(said, ['Could not save the edit. Is the dev server still running?']);
  edits.online = false;

  later(60_000);
  hub.reached = true;
  edits.receive(aState());
  assert.equal(edits.get('one')?.after, 'New');
  await settled();
  assert.deepEqual(calls.map(([name]) => name), ['save', 'save']);
});

test('an edit the hub took is shown for a moment while the hub does not list it, and not for ever', async (t) => {
  const { edits, later } = setUp(t);
  edits.put(anEdit());
  edits.save(anEdit());
  await settled();
  later(4000);
  edits.receive(aState());
  assert.ok(edits.get('one'));
  later(4000);
  edits.receive(aState());
  assert.equal(edits.get('one'), undefined);
});

test('what the hub says stands once it is as new as the change made here', (t) => {
  const { edits } = setUp(t);
  edits.put(anEdit({ after: 'Newer', updatedAt: 5 }));
  edits.receive(aState(anEdit({ updatedAt: 4 })));
  assert.equal(edits.get('one').after, 'Newer');
  edits.receive(aState(anEdit({ after: 'Newer', status: 'sent', updatedAt: 6 })));
  assert.equal(edits.get('one').status, 'sent');
});

test('an edit thrown away stays away while the hub still lists it', (t) => {
  const { edits, later } = setUp(t);
  edits.receive(aState(anEdit()));
  edits.drop('one');
  later(1000);
  edits.receive(aState(anEdit()));
  assert.equal(edits.get('one'), undefined);
});

test('a change the hub could not be asked for is taken back', async (t) => {
  const { edits, hub, said } = setUp(t);
  edits.receive(aState(anEdit()));
  hub.reached = false;
  const sending = edits.send([anEdit()]);
  assert.equal(edits.get('one').status, 'sent');
  assert.equal(await sending, 0);
  assert.equal(edits.get('one').status, 'pending');
  assert.deepEqual(said, ['Could not send. Is the dev server still running?']);
});

test('a change made meanwhile stands when an earlier one is taken back', async (t) => {
  const { edits, hub } = setUp(t);
  edits.receive(aState(anEdit()));
  hub.reached = false;
  const sending = edits.send([anEdit()]);
  edits.put(anEdit({ after: 'Newer', updatedAt: 2000 }));
  await sending;
  assert.equal(edits.get('one').after, 'Newer');
});

test('a send waits for what has to reach the hub before it', async (t) => {
  const { edits } = setUp(t);
  let clipSaved = false;
  edits.put(anEdit());
  edits.save(anEdit(), async () => {
    await settled();
    clipSaved = true;
  });
  const waiting = await edits.waiting();
  assert.deepEqual(waiting.map(({ id }) => id), ['one']);
  assert.equal(clipSaved, true);
});

test('a note that is rejected keeps what was said of it', async (t) => {
  const { edits } = setUp(t);
  edits.receive(aState(anEdit({ kind: 'note', note: 'Lighter', status: 'landed', result: 'Made it lighter' })));
  await edits.reject('one');
  const { thread, status, undo, result } = edits.get('one');
  assert.deepEqual([status, undo, result], ['sent', true, undefined]);
  assert.deepEqual(thread.map(({ by, text }) => [by, text]), [['person', 'Lighter'], ['agent', 'Made it lighter']]);
});
