import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { TICKETS_KEPT, TICKET_MS } from '../dist/hub/routes.js';
import { startHub } from '../dist/hub/server.js';
import { folder, talkTo, writeFiles } from './support.js';

let hub;
let root;
let base;

const call = async (method, path, body, token = hub.token) => {
  const response = await fetch(base + path, {
    method,
    headers: { 'x-lastword-token': token, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: response.status === 200 ? await response.json() : null };
};

/** What every page and agent reads of the hub. */
const hubState = async () => (await call('GET', '/api/state')).body;

/** A request sent exactly as written: `fetch` would tidy the path and replace the Host header. */
const raw = (path, headers = {}) =>
  new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: hub.port, path, headers }, (response) => {
      response.resume();
      response.on('end', () => resolve(response.statusCode));
    });
    req.on('error', reject);
    req.end();
  });

const edit = (id, before, after) => ({
  id,
  kind: 'text',
  page: '/',
  target: { parent: 'src/App.tsx:2:10', callers: [], tag: 'h1' },
  before,
  after,
  reach: 0,
  status: 'pending',
  createdAt: 0,
  updatedAt: 0,
});

before(async () => {
  root = writeFiles(folder('hub'), { 'src/App.tsx': 'export function App() {\n  return <h1>Old words</h1>;\n}\n' });
  hub = await startHub(root);
  base = `http://127.0.0.1:${hub.port}`;
});

after(async () => {
  await hub.close();
});

test('refuses callers without the token, and hosts that are not this machine', async () => {
  assert.equal((await call('GET', '/api/state', undefined, 'wrong')).status, 401);
  assert.equal(await raw('/health', { host: 'evil.example' }), 403);
  assert.equal(await raw('/health'), 200);
});

test('the stream of events opens with a ticket that serves once, for that stream and for a few seconds, and never with the token in its address', async (t) => {
  /** Opens the stream as a page's browser does, with no header unless one is given, and closes it again: gives how it was answered. */
  const stream = async (query, headers = {}) => {
    const stop = new AbortController();
    const response = await fetch(`${base}/api/events?${query}`, { headers, signal: stop.signal });
    stop.abort();
    return response.status;
  };
  const ticket = async () => (await call('POST', '/api/ticket')).body.ticket;
  // The token in the address opens nothing, under any name.
  assert.equal(await stream(`token=${hub.token}`), 401);
  assert.equal(await stream(`ticket=${hub.token}`), 401);
  assert.equal(await stream(''), 401);
  // A ticket is asked for with the token in a header, and holds nothing of it.
  assert.equal((await call('POST', '/api/ticket', undefined, 'wrong')).status, 401);
  const first = await ticket();
  assert.match(first, /^[\w-]{24}$/);
  // It opens the stream and nothing else, and that once.
  assert.equal((await fetch(`${base}/api/state?ticket=${first}`)).status, 401);
  assert.equal(await stream(`ticket=${first}&tab=a&page=%2F`), 200);
  assert.equal(await stream(`ticket=${first}&tab=a&page=%2F`), 401);
  // The token in a header opens it too, as it opens every route.
  assert.equal(await stream('', { 'x-lastword-token': hub.token }), 200);

  // A ticket not used within a few seconds is no good.
  const late = await ticket();
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  t.mock.timers.tick(TICKET_MS + 1);
  assert.equal(await stream(`ticket=${late}`), 401);
  t.mock.timers.reset();
  // Tickets that are asked for and not used do not pile up: past so many, the oldest go.
  const many = [];
  for (let n = 0; n <= TICKETS_KEPT; n++) many.push(await ticket());
  assert.equal(await stream(`ticket=${many[0]}`), 401);
  assert.equal(await stream(`ticket=${many[1]}`), 200);
  assert.equal(await stream(`ticket=${many.at(-1)}`), 200);
});

test('a request that is not JSON, or is too large, is told so, and is no failure of the hub', async () => {
  const post = (body) => fetch(`${base}/api/dismiss`, { method: 'POST', headers: { 'x-lastword-token': hub.token }, body });
  assert.equal((await post('{"ids":')).status, 400);
  assert.equal((await post(JSON.stringify({ ids: ['x'.repeat(3 * 1024 * 1024)] }))).status, 413);
  assert.equal((await post('{"ids":[]}')).status, 200);
});

test('nobody else on the machine can look into the folder that holds the token and what the agent wrote', async () => {
  assert.equal(statSync(join(root, '.lastword')).mode & 0o777, 0o700);
  // One that an earlier release made, open to everyone, is closed.
  const older = folder('hub-older');
  mkdirSync(join(older, '.lastword'), { mode: 0o755 });
  await (await startHub(older)).close();
  assert.equal(statSync(join(older, '.lastword')).mode & 0o777, 0o700);
});

test('serves the scripts at addresses that name their build, which a browser keeps, and finds the build anew for every page', async () => {
  const found = await fetch(`${base}/client/start.js`, { redirect: 'manual' });
  assert.equal(found.status, 302);
  assert.equal(found.headers.get('cache-control'), 'no-store');
  const address = found.headers.get('location');
  assert.match(address, /^\/build\/\w+\/client\/start\.js$/);

  const response = await fetch(base + address);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /javascript/);
  assert.match(response.headers.get('cache-control'), /immutable/);
  assert.equal((await fetch(new URL('../shared/protocol.js', base + address))).status, 200);
  // A page from before the last build gets the files there are now, and its browser does not keep them for that build.
  const older = await fetch(base + address.replace(/\/build\/\w+/, '/build/0123456789ab'));
  assert.equal(older.status, 200);
  assert.equal(older.headers.get('cache-control'), 'no-store');

  // Another build has another address, though a package manager gave its files the time and the length of the old ones.
  const script = fileURLToPath(new URL('../dist/client/start.js', import.meta.url));
  const { atime, mtime } = statSync(script);
  utimesSync(script, atime, mtime);
  assert.notEqual((await fetch(`${base}/client/start.js`, { redirect: 'manual' })).headers.get('location'), address);

  // Nothing outside the editor's own folder can be read through it.
  assert.notEqual(await raw('/client/../hub/main.js'), 200);
  assert.notEqual(await raw('/client/..%2fhub/main.js'), 200);
  assert.notEqual(await raw('/client/%2e%2e/hub/main.js'), 200);
  assert.notEqual(await raw('/build/0/client/..%2fhub/main.js'), 200);
  assert.notEqual(await raw('/build/0/shared/%2e%2e/hub/main.js'), 200);
});

test('an edit goes from the page to the agent and is confirmed in source', async () => {
  await call('POST', '/api/edits', edit('a1', 'Old words', 'New words'));
  assert.equal((await call('POST', '/api/send', {})).body.sent, 1);

  const work = (await call('GET', '/agent/work?agent=t')).body;
  assert.equal(work.edits.length, 1);
  assert.equal(work.edits[0].before, 'Old words');
  assert.equal((await hubState()).edits[0].status, 'working');

  // The agent has not touched the file yet: "done" is taken as a claim, not as proof.
  let results = (await call('POST', '/agent/results?agent=t', { results: [{ id: 'a1', status: 'applied' }] })).body.results;
  assert.equal(results[0].status, 'applied');

  // The page says it still shows the old text.
  await call('POST', '/api/observe', { id: 'a1', shows: 'Old words' });
  let state = (await hubState());
  assert.equal(state.edits[0].status, 'mismatch');
  assert.equal(state.edits[0].result, 'The agent reported this as done, but the page did not change.');

  // Sent again, and this time the file really changes.
  await call('POST', '/api/send', { ids: ['a1'] });
  await call('GET', '/agent/work?agent=t');
  writeFileSync(join(root, 'src/App.tsx'), 'export function App() {\n  return <h1>New words</h1>;\n}\n');
  results = (await call('POST', '/agent/results?agent=t', { results: [{ id: 'a1', status: 'applied' }] })).body.results;
  assert.equal(results[0].status, 'landed');
  state = (await hubState());
  assert.equal(state.edits[0].confirmedBy, 'source');
});

test('the page can confirm an edit before the agent reports, and the report does not undo that', async () => {
  await call('POST', '/api/edits', edit('b1', 'New words', 'Newer words'));
  await call('POST', '/api/send', { ids: ['b1'] });
  await call('GET', '/agent/work?agent=t');
  await call('POST', '/api/observe', { id: 'b1', shows: 'Newer words' });
  let state = (await hubState());
  assert.equal(state.edits.find((e) => e.id === 'b1').status, 'landed');
  await call('POST', '/agent/results?agent=t', { results: [{ id: 'b1', status: 'applied' }] });
  state = (await hubState());
  const done = state.edits.find((e) => e.id === 'b1');
  assert.equal(done.status, 'landed');
  assert.equal(done.confirmedBy, 'page');
});

test('a change of formatting is not confirmed by words that read the same', async () => {
  const bold = {
    ...edit('f1', 'Newer words', 'Newer words'),
    kind: 'block',
    beforeHtml: '<h1>Newer words</h1>',
    afterHtml: '<h1><strong>Newer</strong> words</h1>',
  };
  const applied = async () => {
    await call('POST', '/api/edits', bold);
    await call('POST', '/api/send', { ids: ['f1'] });
    await call('GET', '/agent/work?agent=t');
    await call('POST', '/agent/results?agent=t', { results: [{ id: 'f1', status: 'applied' }] });
  };
  const now = async () => (await hubState()).edits.find((e) => e.id === 'f1');

  // The page reads the same as the edit, but says its markup is as it was.
  await applied();
  await call('POST', '/api/observe', { id: 'f1', shows: 'Newer words', unchanged: true });
  assert.equal((await now()).status, 'mismatch');
  assert.equal((await now()).result, 'The agent reported this as done, but the page did not change.');

  // Once the markup has changed, the same words confirm it.
  await applied();
  await call('POST', '/api/observe', { id: 'f1', shows: 'Newer words' });
  assert.equal((await now()).status, 'landed');
  await call('DELETE', '/api/edits/f1');
});

test('a failed edit keeps the reason, and a revert goes back through the agent', async () => {
  await call('POST', '/api/edits', edit('c1', 'Missing words', 'Other words'));
  await call('POST', '/api/send', { ids: ['c1'] });
  await call('GET', '/agent/work?agent=t');
  await call('POST', '/agent/results?agent=t', { results: [{ id: 'c1', status: 'failed', note: 'Could not find it.' }] });
  let state = (await hubState());
  const failed = state.edits.find((e) => e.id === 'c1');
  assert.equal(failed.status, 'failed');
  assert.equal(failed.result, 'Could not find it.');

  const reverse = (await call('POST', '/api/revert', { id: 'a1', newId: 'a2' })).body;
  assert.equal(reverse.before, 'New words');
  assert.equal(reverse.after, 'Old words');
  assert.equal(reverse.status, 'sent');
  assert.equal(reverse.reverts, 'a1');
  state = (await hubState());
  assert.equal(state.edits.some((e) => e.id === 'a1'), false);
});

test('an edit the agent has in hand cannot be replaced from the page', async () => {
  await call('GET', '/agent/work?agent=t');
  const kept = (await call('POST', '/api/edits', { ...edit('a2', 'x', 'y') })).body;
  assert.equal(kept.status, 'working');
  assert.equal(kept.before, 'New words');
});

test('an agent that asks again gets back what it took and never reported; another agent does not', async () => {
  // "a2" is still in the hands of agent "t": the person turned its change down, or stopped it.
  const other = (await call('GET', '/agent/work?agent=other')).body;
  assert.deepEqual(other.edits, []);
  await call('POST', '/agent/bye?agent=other');

  const work = (await call('GET', '/agent/work?agent=t')).body;
  assert.deepEqual(work.edits.map((e) => e.id), ['a2']);
  assert.deepEqual(work.again, ['a2']);
  assert.equal((await hubState()).edits.find((e) => e.id === 'a2').status, 'working');

  await call('POST', '/agent/results?agent=t', { results: [{ id: 'a2', status: 'failed', note: 'The person turned the change down.' }] });
  const empty = (await call('GET', '/agent/work?agent=t')).body;
  assert.deepEqual(empty.edits, []);
  assert.equal(empty.again, undefined);
});

test('a waiting agent is woken by a send', async () => {
  // Its bridge keeps a stream open, and says on it whether there is work.
  const stream = new AbortController();
  const opened = await fetch(`${base}/agent/events?agent=t`, { headers: { 'x-lastword-token': hub.token }, signal: stream.signal });
  const told = opened.body.pipeThrough(new TextDecoderStream()).getReader();
  assert.match((await told.read()).value, /"work":false/);
  assert.equal((await call('POST', '/agent/waiting?agent=t', { waiting: true })).body.work, false);
  assert.equal((await hubState()).agent.waiting, true);
  await call('POST', '/api/edits', edit('d1', 'Old words', 'Fresh words'));
  const started = Date.now();
  await call('POST', '/api/send', { ids: ['d1'] });
  assert.match((await told.read()).value, /"work":true/);
  assert.ok(Date.now() - started < 1000);
  stream.abort();
  await call('POST', '/agent/waiting?agent=t', { waiting: false });
  const work = (await call('GET', '/agent/work?agent=t')).body;
  assert.deepEqual(work.edits.map((e) => e.id), ['d1']);
});

test('variations go to the agent and come back to the page', async () => {
  const request = {
    id: 'v1',
    page: '/',
    target: { parent: 'src/App.tsx:2:10', callers: [], tag: 'h1' },
    text: 'Old words',
    count: 2,
    instruction: 'shorter',
    surroundings: '',
    status: 'waiting',
    options: [],
    createdAt: 0,
  };
  await call('POST', '/api/variations', request);
  const work = (await call('GET', '/agent/work?agent=t')).body;
  assert.equal(work.variations[0].instruction, 'shorter');
  await call('POST', '/agent/variations?agent=t', { id: 'v1', options: ['Old', 'Words'] });
  const state = (await hubState());
  assert.deepEqual(state.variations[0].options, ['Old', 'Words']);
  assert.equal(state.variations[0].status, 'done');
});

test('an edit sent before the dev server was restarted is still confirmed in the code', async () => {
  const project = writeFiles(folder('hub-restart'), { 'src/App.tsx': 'export function App() {\n  return <h1>Old words</h1>;\n}\n' });

  const first = await startHub(project);
  const page = talkTo(first);
  await page('POST', '/api/edits', edit('r1', 'Old words', 'New words'));
  await page('POST', '/api/send', { ids: ['r1'] });
  await first.close();

  const second = await startHub(project);
  try {
    const ask = talkTo(second);
    const work = await ask('GET', '/agent/work?agent=t');
    assert.deepEqual(work.edits.map((e) => e.id), ['r1']);
    writeFileSync(join(project, 'src/App.tsx'), 'export function App() {\n  return <h1>New words</h1>;\n}\n');
    const { results } = await ask('POST', '/agent/results?agent=t', { results: [{ id: 'r1', status: 'applied' }] });
    assert.deepEqual(results, [{ id: 'r1', status: 'landed' }]);
    assert.equal((await ask('GET', '/api/state')).edits[0].confirmedBy, 'source');
  } finally {
    await second.close();
  }
});

test('a picture of how a note\'s element looked is kept beside the note, and goes with it', async () => {
  const note = { ...edit('look-note', '', ''), kind: 'note', note: 'Make this stand out' };
  const look = { html: '<header style="color:red">Old words</header>', width: 320, height: 48.5, mark: 'abc123', index: 1, of: 3 };
  const file = join(root, '.lastword/looks/look-note.json');
  await call('POST', '/api/edits', note);
  // Nothing was pictured yet: that is an answer, not a failure.
  assert.deepEqual((await call('GET', '/api/edits/look-note/look')).body, { look: null });

  assert.equal((await call('PUT', '/api/edits/look-note/look', look)).status, 200);
  assert.deepEqual((await call('GET', '/api/edits/look-note/look')).body, { look });
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), look);

  // A picture belongs to a note that exists: not to a change of words, to nothing, or to a path.
  await call('POST', '/api/edits', edit('look-text', 'Old words', 'New words'));
  assert.equal((await call('PUT', '/api/edits/look-text/look', look)).status, 400);
  assert.equal((await call('PUT', '/api/edits/no-such-note/look', look)).status, 400);
  assert.equal((await call('PUT', `/api/edits/${encodeURIComponent('../state')}/look`, look)).status, 400);
  assert.equal((await call('PUT', '/api/edits/look-note/look', { html: '<p>x</p>', width: 0, height: 10, mark: 'm' })).status, 400);
  assert.deepEqual((await call('GET', '/api/edits/look-note/look')).body, { look });
  // It is for the page only: the state every page and agent reads does not carry it.
  assert.doesNotMatch(JSON.stringify((await hubState())), /Old words<\/header>/);

  await call('DELETE', '/api/edits/look-note');
  assert.equal(existsSync(file), false);
  assert.deepEqual((await call('GET', '/api/edits/look-note/look')).body, { look: null });
  await call('DELETE', '/api/edits/look-text');
});

test('a note that is reverted takes its picture with it', async () => {
  const project = writeFiles(folder('hub-revert-look'), { 'src/App.tsx': 'export function App() {\n  return <h1>Old words</h1>;\n}\n' });
  const own = await startHub(project);
  try {
    const ask = talkTo(own);
    const file = join(project, '.lastword/looks/gone-note.json');
    await ask('POST', '/api/edits', { ...edit('gone-note', '', ''), kind: 'note', note: 'Make this stand out' });
    await ask('PUT', '/api/edits/gone-note/look', { html: '<h1>Old words</h1>', width: 320, height: 48, mark: 'm' });
    await ask('POST', '/api/send', { ids: ['gone-note'] });
    await ask('GET', '/agent/work?agent=t');
    await ask('POST', '/agent/results?agent=t', { results: [{ id: 'gone-note', status: 'applied' }] });
    assert.equal(existsSync(file), true);

    const reverse = await ask('POST', '/api/revert', { id: 'gone-note', newId: 'gone-note-back' });
    assert.equal(reverse.reverts, 'gone-note');
    // The note is gone, and so is what was kept beside it.
    assert.equal(existsSync(file), false);
  } finally {
    await own.close();
  }
});

test('edits are kept on disk', async () => {
  const project = writeFiles(folder('hub-disk'), { 'src/App.tsx': 'export function App() {\n  return <h1>Old words</h1>;\n}\n' });
  const first = await startHub(project);
  const page = talkTo(first);
  await page('POST', '/api/edits', edit('k1', 'Old words', 'New words'));
  await page('POST', '/api/edits', { ...edit('k2', '', ''), kind: 'note', note: 'Make this stand out' });
  await page('POST', '/api/send', { ids: ['k2'] });
  const kept = (await page('GET', '/api/state')).edits;
  assert.deepEqual(kept.map((e) => [e.id, e.status]), [['k1', 'pending'], ['k2', 'sent']]);
  await first.close();

  // A dev server started again reads them back as they were.
  const second = await startHub(project);
  try {
    assert.deepEqual((await talkTo(second)('GET', '/api/state')).edits, kept);
  } finally {
    await second.close();
  }
});

test('a place in the code is opened in the person\'s editor, and only inside the project', async () => {
  // A script stands in for the editor, so no real one is opened.
  const editor = fileURLToPath(new URL('./fixtures/fake-editor.mjs', import.meta.url));
  // Should it not start, no real one is found in its place: there is only node on the path, not even `ps` to list what runs.
  const environment = { ...process.env };
  for (const name of ['LASTWORD_EDITOR', 'LAUNCH_EDITOR', 'VISUAL', 'EDITOR']) delete process.env[name];
  process.env.PATH = folder('open-path');
  symlinkSync(process.execPath, join(process.env.PATH, 'node'));
  const project = writeFiles(folder('open'), { 'src/App.tsx': 'export function App() {\n  return <h1>Old words</h1>;\n}\n' });
  const outside = join(folder('open-outside'), 'secret.txt');
  writeFileSync(outside, 'not part of the project');
  const opened = join(project, 'opened.jsonl');
  process.env.FAKE_EDITOR_LOG = opened;
  // Started from a Claude Code terminal, the dev server has what that session sets: the editor is not given it.
  const env = join(project, 'env.jsonl');
  process.env.FAKE_EDITOR_ENV = env;
  process.env.CLAUDECODE = '1';
  process.env.CLAUDE_CODE_SESSION_ID = 'the-terminal-session';
  process.env.CLAUDE_CONFIG_DIR = join(project, '.claude');
  const other = await startHub(project, { editor });
  const open = (place) => talkTo(other)('POST', '/api/open', { place });
  try {
    assert.deepEqual(await open('src/App.tsx:2:14'), { opened: true, place: 'src/App.tsx:2:14', detail: 'fake-editor.mjs' });
    // The hub answers once the editor is started; the stand-in writes its line a moment later.
    for (let i = 0; i < 100 && !(existsSync(opened) && readFileSync(opened, 'utf8').trim()); i++) await new Promise((done) => setTimeout(done, 50));
    assert.deepEqual(JSON.parse(readFileSync(opened, 'utf8').trim()), [`${join(project, 'src/App.tsx')}:2:14`]);
    for (let i = 0; i < 100 && !(existsSync(env) && readFileSync(env, 'utf8').trim()); i++) await new Promise((done) => setTimeout(done, 50));
    const names = JSON.parse(readFileSync(env, 'utf8').trim());
    assert.deepEqual([names.includes('CLAUDECODE'), names.includes('CLAUDE_CODE_SESSION_ID'), names.includes('CLAUDE_CONFIG_DIR')], [false, false, true]);

    for (const place of [`${outside}:1:1`, '../secret.txt:1:1', 'src/Missing.tsx:1:1', '']) {
      const refused = await open(place);
      assert.equal(refused.opened, false, place);
    }
    assert.match((await open(`${outside}:1:1`)).detail, /not part of this project/);
    assert.equal(readFileSync(opened, 'utf8').trim().split('\n').length, 1);
    assert.ok(existsSync(outside));

    // An editor may be in a folder with a space in its name, and be given with arguments of its own.
    const spaced = join(folder('open-spaced'), 'My Editor.mjs');
    cpSync(editor, spaced);
    for (const command of [spaced, `${spaced} --wait`]) {
      const named = await startHub(folder('open-named'), { editor: command });
      writeFiles(named.root, { 'a.tsx': 'a' });
      const { detail } = await talkTo(named)('POST', '/api/open', { place: 'a.tsx' });
      await named.close();
      assert.equal(detail, 'My Editor.mjs');
    }
  } finally {
    for (const name of Object.keys(process.env)) if (!(name in environment)) delete process.env[name];
    Object.assign(process.env, environment);
    await other.close();
  }
});
