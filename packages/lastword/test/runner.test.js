import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { startHub } from '../dist/hub/server.js';
import { DATA_NOTICE } from '../dist/mcp/guide.js';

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
  root = realpathSync(mkdtempSync(join(tmpdir(), 'lw-runner-')));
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
  const bare = realpathSync(mkdtempSync(join(tmpdir(), 'lw-runner-bare-')));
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
  const flag = (name) => run.args[run.args.indexOf(name) + 1];
  // It may read, search and change files. Nothing lets it run a command.
  assert.equal(flag('--tools'), 'Read,Edit,Write,Grep,Glob');
  assert.equal(flag('--permission-mode'), 'acceptEdits');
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
  assert.equal(run.args[run.args.indexOf('--resume') + 1], 'stand-in-session');
  assert.equal(run.args[run.args.indexOf('--model') + 1], 'fable');
  assert.equal(run.args[run.args.indexOf('--effort') + 1], 'xhigh');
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
  assert.ok(lines.includes('say: Looked at: Make the tone warmer'));
  assert.match(runs().at(-1).prompt, /"about": "the whole page"/);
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
  assert.deepEqual(made.map((run) => JSON.parse(run.prompt.slice(run.prompt.lastIndexOf('\n{\n') + 1)).id).sort(), ['v1', 'v2']);
  for (const run of made) {
    assert.equal(run.args[run.args.indexOf('--tools') + 1], '');
    assert.ok(run.args.includes('--no-session-persistence'));
  }
  assert.match(source(), /Newer words/);
  plan({ mode: 'apply' });
});

test('an agent of the person\'s own that is listening is given the work instead', async () => {
  plan({ mode: 'apply' });
  const before = runs().length;
  await call('POST', '/agent/hello?agent=mine');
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

test('without Claude Code the page is told why, and what was sent waits', async () => {
  const bare = realpathSync(mkdtempSync(join(tmpdir(), 'lw-runner-none-')));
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
