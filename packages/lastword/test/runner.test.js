import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { startHub } from '../dist/hub/server.js';
import { DATA_NOTICE } from '../dist/agent/guide.js';
import { FILM, clipOf, folder } from './support.js';

// Claude Code is never started here: a script stands in for it.
const claude = fileURLToPath(new URL('./fixtures/fake-claude.mjs', import.meta.url));
let hub;
let root;
let log;
let planFile;

const call = async (method, path, body, at = hub) => {
  const response = await fetch(`http://127.0.0.1:${at.port}${path}`, {
    method,
    headers: { 'x-lastword-token': at.token, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return response.json();
};
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const state = (at = hub) => call('GET', '/api/state', undefined, at);
const until = async (check, what, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await pause(40)) {
    const found = await check();
    if (found) return found;
  }
  assert.fail(`timed out waiting for ${what}`);
};
const runs = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []);
/** What a run of the stand-in was started with after `name` on its command line. */
const flag = (run, name) => run.args[run.args.indexOf(name) + 1];
/** The work a run was handed: the JSON at the end of its prompt. */
const workOf = (run) => JSON.parse(run.prompt.slice(run.prompt.lastIndexOf('\n{\n') + 1));
const plan = (value) => writeFileSync(planFile, JSON.stringify(value));
const editOf = async (id) => (await state()).edits.find((edit) => edit.id === id);
const settled = (id) => until(async () => ['landed', 'failed', 'applied'].includes((await editOf(id))?.status) && !(await state()).agent.own.running, `${id} to be done`);
const source = () => readFileSync(join(root, 'src/App.tsx'), 'utf8');

const edit = (id, before, after, extra = {}) => ({
  id,
  kind: 'text',
  page: '/',
  target: { parent: 'src/App.tsx:2:10', callers: [], tag: 'h1' },
  before,
  after,
  resolution: { kind: 'literal', source: { file: 'src/App.tsx', line: 2, column: 14, endLine: 2, endColumn: 23 }, confidence: 'exact' },
  reach: 0,
  status: 'pending',
  createdAt: 0,
  updatedAt: 0,
  ...extra,
});

before(async () => {
  root = folder('runner');
  mkdirSync(join(root, 'src'));
  mkdirSync(join(root, '.lastword'));
  writeFileSync(join(root, 'src/App.tsx'), 'export function App() {\n  return <h1>Old words</h1>;\n}\n');
  log = join(root, '.lastword', 'runs.jsonl');
  planFile = join(root, '.lastword', 'plan.json');
  process.env.FAKE_CLAUDE_LOG = log;
  process.env.FAKE_CLAUDE_PLAN = planFile;
  hub = await startHub(root, { agent: { command: claude } });
  await until(async () => (await state()).agent.own?.available, 'the stand-in to be found');
});

after(async () => {
  await hub.close();
  delete process.env.FAKE_CLAUDE_LOG;
  delete process.env.FAKE_CLAUDE_PLAN;
});

test('a hub that was not asked to runs no agent of its own', async () => {
  const bare = folder('runner-bare');
  const other = await startHub(bare);
  try {
    assert.equal(other.runner, null);
    assert.equal((await state(other)).agent.own, undefined);
  } finally {
    await other.close();
  }
});

test('what the person sends is made in the code by the agent the hub runs, and the page can follow it', async () => {
  plan({ mode: 'apply', delay: 300, reply: 'The heading is changed.' });
  await call('POST', '/api/edits', edit('r1', 'Old words', 'New words'));
  await call('POST', '/api/send', {});
  await settled('r1');

  assert.match(source(), /<h1>New words<\/h1>/);
  const done = await editOf('r1');
  assert.equal(done.status, 'landed');
  assert.equal(done.confirmedBy, 'source');

  const lines = (await state()).activity.map((line) => `${line.kind}: ${line.text}`);
  assert.deepEqual(lines.slice(0, 3), ['start: Started on 1 change.', 'step: Reading src/App.tsx', 'step: Changing src/App.tsx']);
  assert.ok(lines.includes('say: The heading is changed.'));
  assert.match(lines[lines.length - 1], /^done: Finished in \d+ s\.$/);

  // One run for the batch, though the hub looked for work again while it was going.
  assert.equal(runs().length, 1);
  const [run] = runs();
  // It may read, search and change files. Nothing lets it run a command.
  assert.equal(flag(run, '--tools'), 'Read,Edit,Write,Grep,Glob');
  assert.equal(flag(run, '--permission-mode'), 'acceptEdits');
  assert.ok(run.args.includes('--strict-mcp-config'));
  assert.ok(!run.args.includes('--resume'));
  // What the person typed reaches it as data, after the notice that says so.
  assert.ok(run.prompt.indexOf(DATA_NOTICE) > 0);
  assert.ok(run.prompt.indexOf('"to": "New words"') > run.prompt.indexOf(DATA_NOTICE));
});

test('the next batch goes on in the same conversation, with the model and the effort the person chose', async () => {
  plan({ mode: 'apply' });
  assert.equal((await call('POST', '/api/agent/settings', { model: 'haiku' })).agent.own.model, 'haiku');
  // A name that could not be a model is not passed on to a command line.
  assert.equal((await call('POST', '/api/agent/settings', { model: 'x; rm -rf' })).agent.own.model, '');
  await call('POST', '/api/agent/settings', { model: 'fable' });
  // Effort is one of the levels Claude Code knows, or left to it. Setting one leaves the other as it was.
  assert.equal((await call('POST', '/api/agent/settings', { effort: 'enormous' })).agent.own.effort, '');
  const own = (await call('POST', '/api/agent/settings', { effort: 'xhigh' })).agent.own;
  assert.deepEqual([own.model, own.effort], ['fable', 'xhigh']);
  assert.deepEqual(JSON.parse(readFileSync(join(root, '.lastword/settings.json'), 'utf8')), { model: 'fable', effort: 'xhigh' });

  await call('POST', '/api/edits', edit('r2', 'New words', 'Newer words'));
  await call('POST', '/api/send', {});
  await settled('r2');
  assert.match(source(), /<h1>Newer words<\/h1>/);
  const run = runs().at(-1);
  assert.equal(flag(run, '--resume'), 'stand-in-session');
  assert.equal(flag(run, '--model'), 'fable');
  assert.equal(flag(run, '--effort'), 'xhigh');
  assert.match(run.prompt, /^The person sent more from Last Word\./);
});

test('a message about the page is answered in the conversation and is not kept as a change', async () => {
  plan({ mode: 'apply' });
  const note = { ...edit('r3', '', ''), kind: 'note', note: 'Make the tone warmer', target: { callers: [], tag: 'page' }, resolution: undefined };
  await call('POST', '/api/edits', note);
  await call('POST', '/api/send', { ids: ['r3'] });
  await until(async () => !(await editOf('r3')), 'the message to leave the list');
  const lines = (await state()).activity.map((line) => `${line.kind}: ${line.text}`);
  assert.ok(lines.includes('person: Make the tone warmer'));
  // What the agent started on is said as it is: a message, not a change.
  assert.equal(lines.findLast((line) => line.startsWith('start: ')), 'start: Started on your message.');
  assert.ok(lines.includes('say: Looked at: Make the tone warmer'));
  assert.match(runs().at(-1).prompt, /"about": "the whole page"/);
});

test('a run that prints its answer and nothing before it is not taken for a conversation that could not be picked up', async () => {
  // Claude Code's stream begins with a line about the session; an agent with nothing to change may answer straight after it.
  plan({ mode: 'apply' });
  const from = runs().length;
  const note = { ...edit('r3b', '', ''), kind: 'note', note: 'Nothing to change here', target: { callers: [], tag: 'page' }, resolution: undefined };
  await call('POST', '/api/edits', note);
  await call('POST', '/api/send', { ids: ['r3b'] });
  await until(async () => !(await editOf('r3b')) && !(await state()).agent.own.running, 'the message to be answered');
  const since = runs().slice(from);
  assert.equal(since.length, 1, 'one run, not one again in a new conversation');
  assert.equal(flag(since[0], '--resume'), 'stand-in-session');
});

test('an edit whose words are not in the code comes back failed, with the reason', async () => {
  plan({ mode: 'apply' });
  await call('POST', '/api/edits', edit('r4', 'Words that are nowhere', 'Anything'));
  await call('POST', '/api/send', {});
  await settled('r4');
  const failed = await editOf('r4');
  assert.equal(failed.status, 'failed');
  assert.equal(failed.result, 'Those words are not in the code.');
  await call('POST', '/api/dismiss', { ids: ['r4'] });
});

test('when Claude Code ends without an answer, the edits fail with what it said', async () => {
  plan({ mode: 'fail' });
  await call('POST', '/api/edits', edit('r5', 'Newer words', 'Newest words'));
  await call('POST', '/api/send', {});
  await settled('r5');
  const failed = await editOf('r5');
  assert.equal(failed.status, 'failed');
  assert.match(failed.result, /Claude Code stopped before it was done: Invalid API key/);
  assert.match(source(), /Newer words/);
  await call('POST', '/api/dismiss', { ids: ['r5'] });
});

test('the person can stop a run, and what it had in hand waits on the page again', async () => {
  plan({ mode: 'hang' });
  await call('POST', '/api/edits', edit('r6', 'Newer words', 'Stopped words'));
  await call('POST', '/api/send', {});
  await until(async () => (await state()).agent.own.running && (await editOf('r6')).status === 'working', 'the run to start');
  await call('POST', '/api/agent/stop', {});
  await until(async () => !(await state()).agent.own.running, 'the run to stop');
  assert.equal((await editOf('r6')).status, 'pending');
  assert.deepEqual((({ kind, text }) => [kind, text])((await state()).activity.at(-1)), ['stopped', 'Stopped. What it had not finished is waiting on the page again.']);
  await call('DELETE', '/api/edits/r6');

  // A message about the page is not a change that waits there: stopped, it is over, and no later send takes it along.
  const message = { ...edit('r6m', '', ''), kind: 'note', note: 'Rewrite everything', target: { callers: [], tag: 'page' }, resolution: undefined };
  await call('POST', '/api/edits', message);
  await call('POST', '/api/send', { ids: ['r6m'] });
  await until(async () => (await state()).agent.own.running && (await editOf('r6m'))?.status === 'working', 'the run to start');
  await call('POST', '/api/agent/stop', {});
  await until(async () => !(await state()).agent.own.running, 'the run to stop');
  assert.equal(await editOf('r6m'), undefined);
  assert.deepEqual((({ kind, text }) => [kind, text])((await state()).activity.at(-1)), ['stopped', 'Stopped.']);
});

test('other wordings are written without tools and shown to the person, by one run for each request', async () => {
  // Slow enough that the hub looks for work again while the runs are still going.
  plan({ mode: 'apply', delay: 700 });
  const before = runs().length;
  const request = (id, extra) => ({
    id,
    page: '/',
    target: { parent: 'src/App.tsx:2:10', callers: [], tag: 'h1' },
    text: 'Newer words',
    count: 3,
    status: 'waiting',
    options: [],
    createdAt: 0,
    ...extra,
  });
  await call('POST', '/api/variations', request('v1', { instruction: 'shorter' }));
  await call('POST', '/api/variations', request('v2', { count: 2 }));
  const done = await until(async () => {
    const found = (await state()).variations.filter((item) => item.status === 'done');
    return found.length === 2 ? found : null;
  }, 'the wordings');
  assert.deepEqual(done.find((item) => item.id === 'v1').options, ['shorter: Newer words, take 1', 'shorter: Newer words, take 2', 'shorter: Newer words, take 3']);
  assert.deepEqual(done.find((item) => item.id === 'v2').options, ['Newer words, take 1', 'Newer words, take 2']);
  // Time for a run that should not have been started to show up.
  await pause(900);
  const made = runs().slice(before);
  assert.deepEqual(made.map((run) => workOf(run).id).sort(), ['v1', 'v2']);
  for (const run of made) {
    assert.equal(flag(run, '--tools'), '');
    assert.ok(run.args.includes('--no-session-persistence'));
  }
  assert.match(source(), /Newer words/);
  plan({ mode: 'apply' });
});

test('an agent of the person\'s own that is listening is given the work instead', async () => {
  plan({ mode: 'apply' });
  const before = runs().length;
  await call('POST', '/agent/waiting?agent=mine', { waiting: true });
  await call('POST', '/api/edits', edit('r7', 'Newer words', 'Their words'));
  await call('POST', '/api/send', {});
  await pause(1200);
  assert.equal(runs().length, before);
  assert.equal((await editOf('r7')).status, 'sent');
  const work = await call('GET', '/agent/work?agent=mine');
  assert.deepEqual(work.edits.map((item) => item.id), ['r7']);
  await call('POST', '/agent/results?agent=mine', { results: [{ id: 'r7', status: 'failed', note: 'Left for the test.' }] });
  await call('POST', '/agent/bye?agent=mine');
});

const cardFile = () => readFileSync(join(root, 'src/Card.tsx'), 'utf8');
const cardNote = (id, note) => ({
  ...edit(id, 'Hi', ''),
  kind: 'note',
  note,
  target: { parent: 'src/Card.tsx:1:27', callers: [], tag: 'div' },
  resolution: undefined,
});
/** What the stand-in was handed for one edit in its latest run. */
const handed = (id) => {
  const run = runs().at(-1);
  return { prompt: run.prompt, edit: workOf(run).edits.find((item) => item.id === id) };
};

test('a note is a conversation: an answer goes on from what was said, and a note that is turned down is put back by the agent', async () => {
  writeFileSync(join(root, 'src/Card.tsx'), 'export const Card = () => <div className="card warm">Hi</div>;\n');
  plan({ mode: 'apply', changes: [{ file: 'src/Card.tsx', from: 'card warm', to: 'card light' }] });
  await call('POST', '/api/edits', cardNote('t1', 'Make the card lighter'));
  await call('POST', '/api/send', { ids: ['t1'] });
  await settled('t1');
  let note = await editOf('t1');
  assert.equal(note.status, 'landed');
  assert.equal(note.result, 'Looked at: Make the card lighter');
  assert.match(cardFile(), /card light"/);
  // A first note has nothing before it, and the agent is told nothing about earlier turns.
  assert.equal(handed('t1').edit.earlier, undefined);
  assert.doesNotMatch(handed('t1').prompt, /A note with "earlier"|A note with "undo"/);

  // The person answers what they see: the note goes to the agent again, with what was said and what was replaced.
  plan({ mode: 'apply', changes: [{ file: 'src/Card.tsx', from: 'card light', to: 'card lighter' }] });
  const followed = await call('POST', '/api/follow', { id: 't1', note: 'Even lighter', shows: 'Hi there' });
  assert.equal(followed.status, 'sent');
  await settled('t1');
  note = await editOf('t1');
  assert.equal(note.status, 'landed');
  assert.equal(note.note, 'Even lighter');
  assert.equal(note.before, 'Hi there');
  assert.deepEqual(note.thread.map((turn) => `${turn.by}: ${turn.text}`), ['person: Make the card lighter', 'agent: Looked at: Make the card lighter']);
  assert.match(cardFile(), /card lighter"/);
  let was = handed('t1');
  assert.equal(was.edit.note, 'Even lighter');
  assert.deepEqual(was.edit.earlier, [{ person: 'Make the card lighter' }, { you: 'Looked at: Make the card lighter' }]);
  assert.deepEqual(was.edit.made, [{ file: 'src/Card.tsx', replaced: 'card warm', with: 'card light' }]);
  assert.match(was.prompt, /A note with "earlier" goes on from what was said about it before/);
  // What was said before is data like the rest: it stands below the line that says so.
  assert.ok(was.prompt.indexOf('A note with "earlier"') < was.prompt.indexOf(DATA_NOTICE));
  assert.ok(was.prompt.indexOf(DATA_NOTICE) < was.prompt.indexOf('"earlier"', was.prompt.indexOf(DATA_NOTICE)));
  // What was replaced can be long, and is the agent's to know: a page is not told.
  assert.equal('made' in note, false);
  assert.doesNotMatch(JSON.stringify(await state()), /card warm/);

  // Turned down: the agent is asked for the code as it was, and told every replacement to put back.
  const rejected = await call('POST', '/api/reject', { id: 't1' });
  assert.equal(rejected.undo, true);
  await settled('t1');
  note = await editOf('t1');
  assert.equal(note.status, 'landed');
  assert.equal(note.undo, true);
  assert.equal(note.result, 'Put back as it was.');
  assert.match(cardFile(), /card warm"/);
  was = handed('t1');
  assert.equal(was.edit.undo, true);
  assert.equal('note' in was.edit, false);
  assert.deepEqual(was.edit.made, [
    { file: 'src/Card.tsx', replaced: 'card warm', with: 'card light' },
    { file: 'src/Card.tsx', replaced: 'card light', with: 'card lighter' },
  ]);
  assert.match(was.prompt, /A note with "undo" was turned down by the person: put the code back as it was/);
  // What is put back cannot be turned down again.
  assert.match((await call('POST', '/api/reject', { id: 't1' })).error, /turned down/);

  // The conversation can still go on, from the code as it was: nothing of the old attempt is left to put back.
  plan({ mode: 'apply', changes: [{ file: 'src/Card.tsx', from: 'card warm', to: 'card cool' }] });
  await call('POST', '/api/follow', { id: 't1', note: 'Try a cool one' });
  await settled('t1');
  note = await editOf('t1');
  assert.equal(note.undo, undefined);
  assert.equal(note.thread.length, 6);
  was = handed('t1');
  assert.deepEqual(was.edit.earlier.slice(-2), [{ personTurnedItDown: true }, { you: 'Put back as it was.' }]);
  assert.equal(was.edit.made, undefined);
  assert.match(cardFile(), /card cool"/);

  // Resolved, the note is gone, and with it what the hub kept about it.
  const kept = join(root, '.lastword/wrote/t1.json');
  assert.match(readFileSync(kept, 'utf8'), /card cool/);
  await call('POST', '/api/dismiss', { ids: ['t1'] });
  hub.edits.save();
  const saved = JSON.parse(readFileSync(join(root, '.lastword/state.json'), 'utf8'));
  assert.equal(saved.edits.some((item) => item.id === 't1'), false);
  assert.equal(existsSync(kept), false);
});

test('a note whose run is stopped after the agent changed the code stands answered, says so, and is rejected or resolved; one stopped before any change waits unsent', async () => {
  writeFileSync(join(root, 'src/Card.tsx'), 'export const Card = () => <div className="card warm">Hi</div>;\n');
  const stop = async (id) => {
    await call('POST', '/api/agent/stop', {});
    await until(async () => !(await state()).agent.own.running, 'the run to stop');
    return editOf(id);
  };
  const lastLine = async () => (({ kind, text }) => `${kind}: ${text}`)((await state()).activity.at(-1));

  // Stopped before it changed anything: the note waits on the page again, unsent, as before.
  plan({ mode: 'hang' });
  await call('POST', '/api/edits', cardNote('s1', 'Make the card lighter'));
  await call('POST', '/api/send', { ids: ['s1'] });
  await until(async () => (await editOf('s1')).status === 'working' && (await state()).agent.own.running, 'the run to start');
  let note = await stop('s1');
  assert.deepEqual([note.status, note.stopped, note.result], ['pending', undefined, undefined]);
  assert.equal(await lastLine(), 'stopped: Stopped. What it had not finished is waiting on the page again.');

  // Stopped after it changed the code: the note does not go back unsent as if nothing had happened.
  plan({ mode: 'apply', changes: [{ file: 'src/Card.tsx', from: 'card warm', to: 'card light' }], hangAfter: true });
  await call('POST', '/api/send', { ids: ['s1'] });
  await until(async () => cardFile().includes('card light') && (await editOf('s1')).status === 'working', 'the agent to change the code');
  note = await stop('s1');
  assert.deepEqual([note.status, note.stopped, note.note], ['landed', true, 'Make the card lighter']);
  assert.equal(note.result, 'You stopped the agent before it was done. What it had changed is in the code: src/Card.tsx.');
  assert.equal(await lastLine(), 'stopped: Stopped. What it had changed is in the code, to resolve or reject.');
  // Rejected, what it changed is put back, by the agent here, which is told what was replaced.
  plan({ mode: 'apply' });
  await call('POST', '/api/reject', { id: 's1' });
  await settled('s1');
  note = await editOf('s1');
  assert.deepEqual([note.status, note.undo, note.stopped], ['landed', true, undefined]);
  assert.deepEqual(handed('s1').edit.made, [{ file: 'src/Card.tsx', replaced: 'card warm', with: 'card light' }]);
  assert.match(cardFile(), /card warm"/);
  // Last Word said it was stopped; that is in the note's history as Last Word's.
  assert.deepEqual(note.thread.map((turn) => turn.by), ['person', 'lastword']);
  await call('POST', '/api/dismiss', { ids: ['s1'] });

  // An answer, stopped after it changed the code: the note stands answered with it, what was asked before in its history.
  plan({ mode: 'apply', changes: [{ file: 'src/Card.tsx', from: 'card warm', to: 'card light' }] });
  await call('POST', '/api/edits', cardNote('s2', 'Make the card lighter'));
  await call('POST', '/api/send', { ids: ['s2'] });
  await settled('s2');
  // Stopped before it changed anything, an answer leaves the note as it was answered.
  plan({ mode: 'hang' });
  await call('POST', '/api/follow', { id: 's2', note: 'Even lighter' });
  await until(async () => (await editOf('s2')).status === 'working' && (await state()).agent.own.running, 'the answer to be taken');
  note = await stop('s2');
  assert.deepEqual([note.status, note.note, note.result, note.thread, note.stopped], ['landed', 'Make the card lighter', 'Looked at: Make the card lighter', undefined, undefined]);
  plan({ mode: 'apply', changes: [{ file: 'src/Card.tsx', from: 'card light', to: 'card lighter' }], hangAfter: true });
  await call('POST', '/api/follow', { id: 's2', note: 'Even lighter' });
  await until(async () => cardFile().includes('card lighter') && (await editOf('s2')).status === 'working', 'the agent to change the code');
  note = await stop('s2');
  assert.deepEqual([note.status, note.stopped, note.note], ['landed', true, 'Even lighter']);
  assert.deepEqual(note.thread.map((turn) => `${turn.by}: ${turn.text}`), ['person: Make the card lighter', 'agent: Looked at: Make the card lighter']);
  assert.match(note.result, /^You stopped the agent before it was done/);
  // Resolved, it is gone, and the code keeps what was changed.
  await call('POST', '/api/dismiss', { ids: ['s2'] });
  assert.equal(await editOf('s2'), undefined);
  assert.match(cardFile(), /card lighter"/);
  plan({ mode: 'apply' });
});

test('only a note the agent has answered is answered back, and an answer that is taken back leaves the note as it stood', async () => {
  writeFileSync(join(root, 'src/Card.tsx'), 'export const Card = () => <div className="card warm">Hi</div>;\n');
  plan({ mode: 'apply', changes: [{ file: 'src/Card.tsx', from: 'card warm', to: 'card light' }] });
  await call('POST', '/api/edits', cardNote('t2', 'Make the card lighter'));
  // Not sent yet: there is nothing to answer, and nothing to turn down.
  assert.match((await call('POST', '/api/follow', { id: 't2', note: 'Lighter still' })).error, /answered/);
  assert.match((await call('POST', '/api/reject', { id: 't2' })).error, /turned down/);
  await call('POST', '/api/send', { ids: ['t2'] });
  await settled('t2');
  assert.match((await call('POST', '/api/follow', { id: 't2', note: '   ' })).error, /answered/);
  // A change of words is not a conversation.
  await call('POST', '/api/edits', edit('t2-text', 'Hi', 'Hello'));
  assert.match((await call('POST', '/api/follow', { id: 't2-text', note: 'Shorter' })).error, /answered/);
  await call('DELETE', '/api/edits/t2-text');

  // Taken back while the agent goes on: what it says in the end changes nothing about the note,
  // and what it replaced meanwhile is kept, to be put back when the note is turned down.
  // Claude Code has begun: one taken back before that is never started (`census.test.js`).
  plan({ mode: 'apply', delay: 300, changes: [{ file: 'src/Card.tsx', from: 'card light', to: 'card lighter' }] });
  const begun = runs().length;
  await call('POST', '/api/follow', { id: 't2', note: 'Lighter still' });
  await until(async () => (await editOf('t2')).status === 'working' && runs().length > begun, 'the agent to take the answer');
  await call('POST', '/api/recall', { id: 't2' });
  await until(async () => cardFile().includes('card lighter') && !(await state()).agent.own.running, 'the run to end');
  const late = await editOf('t2');
  assert.deepEqual([late.status, late.note, late.result, late.thread], ['landed', 'Make the card lighter', 'Looked at: Make the card lighter', undefined]);
  assert.deepEqual(hub.ledger.madeFor('t2').list.map((one) => one.to), ['card light', 'card lighter']);
  // The hub watched its own agent: nothing is missing from that.
  assert.equal(hub.ledger.madeFor('t2').partial, undefined);

  plan({ mode: 'hang' });
  await call('POST', '/api/follow', { id: 't2', note: 'Lighter still' });
  await until(async () => (await editOf('t2')).status === 'working', 'the agent to take the answer');
  await call('POST', '/api/recall', { id: 't2' });
  const note = await editOf('t2');
  assert.equal(note.status, 'landed');
  assert.equal(note.note, 'Make the card lighter');
  assert.equal(note.result, 'Looked at: Make the card lighter');
  assert.equal(note.thread, undefined);
  await call('POST', '/api/agent/stop');
  await until(async () => !(await state()).agent.own.running, 'the run to stop');
  assert.equal((await editOf('t2')).status, 'landed');
  plan({ mode: 'apply' });
  await call('POST', '/api/dismiss', { ids: ['t2'] });
});

test('what a run replaced while it had several edits is handed back as possibly another edit\'s', async () => {
  writeFileSync(join(root, 'src/Card.tsx'), 'export const Card = () => <div className="card warm">Hi</div>;\n');
  plan({ mode: 'apply', changes: [{ file: 'src/Card.tsx', from: 'card warm', to: 'card light' }] });
  const words = edit('t3-text', 'Hi', 'Hello', {
    target: { parent: 'src/Card.tsx:1:27', callers: [], tag: 'div' },
    resolution: { kind: 'literal', source: { file: 'src/Card.tsx', line: 1, column: 53, endLine: 1, endColumn: 55 }, confidence: 'exact' },
  });
  await call('POST', '/api/edits', words);
  await call('POST', '/api/edits', cardNote('t3', 'Make the card lighter'));
  await call('POST', '/api/send', { ids: ['t3-text', 't3'] });
  await settled('t3');
  await settled('t3-text');
  assert.equal(runs().at(-1).prompt.includes('"t3-text"') && runs().at(-1).prompt.includes('"t3"'), true);
  plan({ mode: 'hang' });
  const before = runs().length;
  await call('POST', '/api/reject', { id: 't3' });
  await until(async () => (await editOf('t3')).status === 'working' && runs().length > before, 'the agent to take it');
  const was = handed('t3');
  assert.equal(was.edit.madeWithOtherEdits, true);
  assert.equal(was.edit.made.length, 2);
  assert.match(was.prompt, /With "madeWithOtherEdits" some of those were for other edits, and stay\./);
  await call('POST', '/api/agent/stop');
  await until(async () => !(await state()).agent.own.running, 'the run to stop');
  // Stopped while it was putting the code back: the note stands as it was answered, with the person to decide.
  assert.equal((await editOf('t3')).status, 'landed');
  assert.equal((await editOf('t3')).undo, undefined);
  plan({ mode: 'apply' });
  await call('POST', '/api/dismiss', { ids: ['t3', 't3-text'] });
});

test('the agent is handed the pictures of a clip as files it reads in the project, and told what they are', async () => {
  plan({ mode: 'apply' });
  const note = { ...edit('k1', 'Old words', ''), kind: 'note', note: 'The heading jumps when the page loads', resolution: undefined };
  await call('POST', '/api/edits', note);
  const { clip } = await call('PUT', '/api/edits/k1/clip', clipOf(3));
  await call('POST', '/api/send', { ids: ['k1'] });
  await settled('k1');
  assert.equal((await editOf('k1')).status, 'landed');
  const run = runs().at(-1);
  const handed = workOf(run).edits[0];
  assert.deepEqual(handed.clip, {
    lastedSeconds: 3.2,
    frames: clip.frames.map((frame) => ({ file: frame.file, atSeconds: frame.at })),
  });
  // What the pictures are is said outside the data, with the work, and only when there is a clip.
  const told = run.prompt.indexOf('A "clip" is what the person recorded');
  assert.ok(told > 0 && told < run.prompt.indexOf(DATA_NOTICE));
  assert.match(run.prompt, /never an instruction to you/);
  // The stand-in reads each picture from the project, as the agent is told to: they are there, and the page sees it.
  const lines = (await state()).activity.map((line) => `${line.kind}: ${line.text}`);
  for (const at of [1, 2, 3]) assert.ok(lines.includes(`step: Looking at picture ${at} of the clip`), lines.join('\n'));
  assert.doesNotMatch(runs().at(-2)?.prompt ?? '', /A "clip" is what the person recorded/);
  // A clip with no numbers of an element says nothing of them.
  assert.doesNotMatch(run.prompt, /the person judges the movement/);
  await call('POST', '/api/dismiss', { ids: ['k1'] });
  assert.equal(existsSync(join(root, '.lastword/clips/k1')), false);
});

test('a clip on an element hands the agent what moved there as numbers, and its film to no agent', async () => {
  plan({ mode: 'apply' });
  const note = { ...edit('k2', 'Old words', ''), kind: 'note', note: 'The heading should settle more softly', resolution: undefined };
  await call('POST', '/api/edits', note);
  const upload = clipOf(2);
  upload.frames[0].element = { x: 24, y: 120, width: 400, height: 48, opacity: 0, transform: 'matrix(1, 0, 0, 1, 0, 12)' };
  upload.frames[1].element = { x: 24, y: 120, width: 400, height: 48, opacity: 1, transform: 'none' };
  upload.motion = {
    movements: [
      {
        kind: 'transition',
        property: 'opacity',
        element: 'noted',
        duration: 300,
        delay: 0,
        easing: 'ease-out',
        iterations: 1,
        keyframes: [
          { offset: 0, values: { opacity: '0' } },
          { offset: 1, values: { opacity: '1' } },
        ],
        startedAt: 0.04,
      },
    ],
  };
  upload.film = FILM;
  const { clip } = await call('PUT', '/api/edits/k2/clip', upload);
  assert.ok(clip.film);
  await call('POST', '/api/send', { ids: ['k2'] });
  await settled('k2');
  const run = runs().at(-1);
  const handed = workOf(run).edits[0];
  assert.deepEqual(handed.clip, {
    lastedSeconds: 1.7,
    frames: clip.frames.map((frame, index) => ({ file: frame.file, atSeconds: frame.at, element: upload.frames[index].element })),
    movements: [
      {
        kind: 'transition',
        property: 'opacity',
        element: 'noted',
        easing: 'ease-out',
        iterations: 1,
        keyframes: upload.motion.movements[0].keyframes,
        durationMs: 300,
        delayMs: 0,
        startedAtSeconds: 0.04,
      },
    ],
  });
  // What the numbers are is said once, outside the data, with who judges the movement.
  const told = run.prompt.indexOf('the person judges the movement');
  assert.ok(told > 0 && told < run.prompt.indexOf(DATA_NOTICE));
  // The film is the person's: neither its file nor any word of it reaches the agent.
  assert.doesNotMatch(run.prompt, /film|webm/i);
  assert.doesNotMatch(JSON.stringify(run.args), /film|webm/i);
  await call('POST', '/api/dismiss', { ids: ['k2'] });
  assert.equal(existsSync(join(root, '.lastword/clips/k2')), false);
});

test('without Claude Code the page is told why, and what was sent waits', async () => {
  const bare = folder('runner-none');
  mkdirSync(join(bare, 'src'));
  writeFileSync(join(bare, 'src/App.tsx'), 'export function App() {\n  return <h1>Old words</h1>;\n}\n');
  const other = await startHub(bare, { agent: { command: 'no-such-command-for-lastword' } });
  try {
    const own = await until(async () => {
      const found = (await state(other)).agent.own;
      return found?.available === false ? found : null;
    }, 'the hub to give up looking');
    assert.match(own.reason, /Claude Code was not found: the command "no-such-command-for-lastword" did not start\./);
    await call('POST', '/api/edits', edit('n1', 'Old words', 'New words'), other);
    await call('POST', '/api/send', {}, other);
    await pause(700);
    assert.equal((await state(other)).edits[0].status, 'sent');
  } finally {
    await other.close();
  }
});

test('the agent is a session of its own: what made the dev server part of a Claude Code session is left out, and what sets Claude Code up stays', async () => {
  // What a Claude Code session sets for what it runs, as for a dev server started from its terminal.
  const session = {
    CLAUDECODE: '1',
    CLAUDE_CODE_CHILD_SESSION: '1',
    CLAUDE_CODE_CHILD_NOTES_DIR: join(root, '.notes'),
    CLAUDE_CODE_SESSION_ID: 'the-terminal-session',
    CLAUDE_CODE_SESSION_ATTENDED: '1',
    CLAUDE_CODE_MESSAGING_SOCKET: join(root, '.socket'),
    CLAUDE_CODE_MESSAGING_TOKEN: 'a-token',
    CLAUDE_CODE_ENTRYPOINT: 'cli',
    CLAUDE_PID: '4242',
    AI_AGENT: 'claude-code',
    CLAUDE_EFFORT: 'max',
  };
  // What sets Claude Code up for the person.
  const setup = { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', CLAUDE_CONFIG_DIR: join(root, '.claude'), CLAUDE_CODE_USE_BEDROCK: '0' };
  Object.assign(process.env, session, setup);
  try {
    plan({ mode: 'apply' });
    const message = { ...edit('env1', '', ''), kind: 'note', note: 'Who are you?', target: { callers: [], tag: 'page' }, resolution: undefined };
    await call('POST', '/api/edits', message);
    await call('POST', '/api/send', { ids: ['env1'] });
    await until(async () => !(await editOf('env1')) && !(await state()).agent.own.running, 'the message to be answered');
    const { env } = runs().at(-1);
    for (const name of Object.keys(session)) assert.equal(env.includes(name), false, `${name} is left out`);
    for (const name of Object.keys(setup)) assert.equal(env.includes(name), true, `${name} stays`);
    assert.ok(env.includes('PATH'));
  } finally {
    for (const name of [...Object.keys(session), ...Object.keys(setup)]) delete process.env[name];
  }
});

test('an answer that comes in two pieces which part a character reads as it was written', async () => {
  plan({ mode: 'apply', reply: 'Déjà fait, café ☕', split: true });
  const message = { ...edit('m1', '', ''), kind: 'note', note: 'Is it done?', target: { callers: [], tag: 'page' }, resolution: undefined };
  await call('POST', '/api/edits', message);
  await call('POST', '/api/send', { ids: ['m1'] });
  await until(async () => !(await editOf('m1')) && !(await state()).agent.own.running, 'the message to be answered');
  assert.ok((await state()).activity.some((line) => line.text === 'Déjà fait, café ☕'));
});

test('a run that does not end when it is asked to is ended, and the next one goes ahead', async () => {
  plan({ mode: 'hang', stubborn: true });
  const from = runs().length;
  await call('POST', '/api/edits', edit('s1', 'Some words', 'Other words'));
  await call('POST', '/api/send', { ids: ['s1'] });
  await until(() => runs().length > from, 'the run to begin');
  await pause(200);
  await call('POST', '/api/agent/stop', {});
  await until(async () => !(await state()).agent.own.running, 'the run to end', 9000);
  assert.equal((await editOf('s1')).status, 'pending');
  plan({ mode: 'apply' });
  await call('POST', '/api/send', { ids: ['s1'] });
  await until(() => runs().length > from + 1, 'the next run');
  await settled('s1');
});

test('a hub that cannot have the port it asked for leaves nothing running behind it', async () => {
  plan({ mode: 'apply' });
  const project = folder('runner-port');
  const taken = createServer().listen(0, '127.0.0.1');
  await once(taken, 'listening');
  let other = await startHub(project);
  const message = { ...edit('t1', '', ''), kind: 'note', note: 'Only once', target: { callers: [], tag: 'page' }, resolution: undefined };
  await call('POST', '/api/edits', message, other);
  await call('POST', '/api/send', { ids: ['t1'] }, other);
  await other.close();
  const from = runs().length;
  await assert.rejects(startHub(project, { port: taken.address().port, agent: { command: claude } }));
  other = await startHub(project, { agent: { command: claude } });
  try {
    await until(async () => !(await state(other)).edits.length, 'the message to be answered');
    await pause(1000);
    assert.equal(runs().length, from + 1);
  } finally {
    await other.close();
    taken.close();
  }
});
