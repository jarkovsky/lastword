import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { startHub } from '../dist/hub/server.js';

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
  root = mkdtempSync(join(tmpdir(), 'lw-hub-'));
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src/App.tsx'), 'export function App() {\n  return <h1>Old words</h1>;\n}\n');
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

test('serves the editor script', async () => {
  const response = await fetch(`${base}/client/editor.js`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /javascript/);
  // Nothing outside the editor's own folder can be read through it.
  assert.notEqual(await raw('/client/../hub/main.js'), 200);
  assert.notEqual(await raw('/client/..%2fhub/main.js'), 200);
  assert.notEqual(await raw('/client/%2e%2e/hub/main.js'), 200);
});

test('an edit goes from the page to the agent and is confirmed in source', async () => {
  await call('POST', '/api/edits', edit('a1', 'Old words', 'New words'));
  assert.equal((await call('POST', '/api/send', {})).body.sent, 1);

  await call('POST', '/agent/hello?agent=t');
  const work = (await call('GET', '/agent/work?agent=t&wait=0')).body;
  assert.equal(work.edits.length, 1);
  assert.equal(work.edits[0].before, 'Old words');
  assert.equal((await call('GET', '/api/state')).body.edits[0].status, 'working');

  // The agent has not touched the file yet: "done" is taken as a claim, not as proof.
  let results = (await call('POST', '/agent/results?agent=t', { results: [{ id: 'a1', status: 'applied' }] })).body.results;
  assert.equal(results[0].status, 'applied');

  // The page says it still shows the old text.
  await call('POST', '/api/observe', { id: 'a1', shows: 'Old words' });
  let state = (await call('GET', '/api/state')).body;
  assert.equal(state.edits[0].status, 'mismatch');
  assert.equal(state.edits[0].result, 'The agent reported this as done, but the page did not change.');

  // Sent again, and this time the file really changes.
  await call('POST', '/api/send', { ids: ['a1'] });
  await call('GET', '/agent/work?agent=t&wait=0');
  writeFileSync(join(root, 'src/App.tsx'), 'export function App() {\n  return <h1>New words</h1>;\n}\n');
  results = (await call('POST', '/agent/results?agent=t', { results: [{ id: 'a1', status: 'applied' }] })).body.results;
  assert.equal(results[0].status, 'landed');
  state = (await call('GET', '/api/state')).body;
  assert.equal(state.edits[0].confirmedBy, 'source');
});

test('the page can confirm an edit before the agent reports, and the report does not undo that', async () => {
  await call('POST', '/api/edits', edit('b1', 'New words', 'Newer words'));
  await call('POST', '/api/send', { ids: ['b1'] });
  await call('GET', '/agent/work?agent=t&wait=0');
  await call('POST', '/api/observe', { id: 'b1', shows: 'Newer words' });
  let state = (await call('GET', '/api/state')).body;
  assert.equal(state.edits.find((e) => e.id === 'b1').status, 'landed');
  await call('POST', '/agent/results?agent=t', { results: [{ id: 'b1', status: 'applied' }] });
  state = (await call('GET', '/api/state')).body;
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
    await call('GET', '/agent/work?agent=t&wait=0');
    await call('POST', '/agent/results?agent=t', { results: [{ id: 'f1', status: 'applied' }] });
  };
  const now = async () => (await call('GET', '/api/state')).body.edits.find((e) => e.id === 'f1');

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
  await call('GET', '/agent/work?agent=t&wait=0');
  await call('POST', '/agent/results?agent=t', { results: [{ id: 'c1', status: 'failed', note: 'Could not find it.' }] });
  let state = (await call('GET', '/api/state')).body;
  const failed = state.edits.find((e) => e.id === 'c1');
  assert.equal(failed.status, 'failed');
  assert.equal(failed.result, 'Could not find it.');

  const reverse = (await call('POST', '/api/revert', { id: 'a1', newId: 'a2' })).body;
  assert.equal(reverse.before, 'New words');
  assert.equal(reverse.after, 'Old words');
  assert.equal(reverse.status, 'sent');
  assert.equal(reverse.reverts, 'a1');
  state = (await call('GET', '/api/state')).body;
  assert.equal(state.edits.some((e) => e.id === 'a1'), false);
});

test('an edit the agent has in hand cannot be replaced from the page', async () => {
  await call('GET', '/agent/work?agent=t&wait=0');
  const kept = (await call('POST', '/api/edits', { ...edit('a2', 'x', 'y') })).body;
  assert.equal(kept.status, 'working');
  assert.equal(kept.before, 'New words');
});

test('an agent that asks again gets back what it took and never reported; another agent does not', async () => {
  // "a2" is still in the hands of agent "t": the person turned its change down, or stopped it.
  const other = (await call('GET', '/agent/work?agent=other&wait=0')).body;
  assert.deepEqual(other.edits, []);
  await call('POST', '/agent/bye?agent=other');

  const work = (await call('GET', '/agent/work?agent=t&wait=0')).body;
  assert.deepEqual(work.edits.map((e) => e.id), ['a2']);
  assert.deepEqual(work.again, ['a2']);
  assert.equal((await call('GET', '/api/state')).body.edits.find((e) => e.id === 'a2').status, 'working');

  await call('POST', '/agent/results?agent=t', { results: [{ id: 'a2', status: 'failed', note: 'The person turned the change down.' }] });
  const empty = (await call('GET', '/agent/work?agent=t&wait=0')).body;
  assert.deepEqual(empty.edits, []);
  assert.equal(empty.again, undefined);
});

test('a waiting agent is woken by a send', async () => {
  const waiting = call('GET', '/agent/work?agent=t&wait=5');
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal((await call('GET', '/api/state')).body.agent.waiting, true);
  await call('POST', '/api/edits', edit('d1', 'Old words', 'Fresh words'));
  const started = Date.now();
  await call('POST', '/api/send', { ids: ['d1'] });
  const work = (await waiting).body;
  assert.ok(Date.now() - started < 1000);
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
  const work = (await call('GET', '/agent/work?agent=t&wait=0')).body;
  assert.equal(work.variations[0].instruction, 'shorter');
  await call('POST', '/agent/variations?agent=t', { id: 'v1', options: ['Old', 'Words'] });
  const state = (await call('GET', '/api/state')).body;
  assert.deepEqual(state.variations[0].options, ['Old', 'Words']);
  assert.equal(state.variations[0].status, 'done');
});

test('an edit sent before the dev server was restarted is still confirmed in the code', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'lw-hub-restart-'));
  mkdirSync(join(folder, 'src'));
  writeFileSync(join(folder, 'src/App.tsx'), 'export function App() {\n  return <h1>Old words</h1>;\n}\n');
  const ask = (at, method, path, body) =>
    fetch(`http://127.0.0.1:${at.port}${path}`, {
      method,
      headers: { 'x-lastword-token': at.token, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    }).then((response) => response.json());

  const first = await startHub(folder);
  await ask(first, 'POST', '/api/edits', edit('r1', 'Old words', 'New words'));
  await ask(first, 'POST', '/api/send', { ids: ['r1'] });
  await first.close();

  const second = await startHub(folder);
  try {
    const work = await ask(second, 'GET', '/agent/work?agent=t&wait=0');
    assert.deepEqual(work.edits.map((e) => e.id), ['r1']);
    writeFileSync(join(folder, 'src/App.tsx'), 'export function App() {\n  return <h1>New words</h1>;\n}\n');
    const { results } = await ask(second, 'POST', '/agent/results?agent=t', { results: [{ id: 'r1', status: 'applied' }] });
    assert.deepEqual(results, [{ id: 'r1', status: 'landed' }]);
    assert.equal((await ask(second, 'GET', '/api/state')).edits[0].confirmedBy, 'source');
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
  assert.doesNotMatch(JSON.stringify((await call('GET', '/api/state')).body), /Old words<\/header>/);

  await call('DELETE', '/api/edits/look-note');
  assert.equal(existsSync(file), false);
  assert.deepEqual((await call('GET', '/api/edits/look-note/look')).body, { look: null });
  await call('DELETE', '/api/edits/look-text');
});

test('edits are kept on disk', async () => {
  hub.store.save();
  const saved = JSON.parse(readFileSync(join(root, '.lastword/state.json'), 'utf8'));
  assert.ok(saved.edits.length >= 3);
});

test('a place in the code is opened in the person\'s editor, and only inside the project', async () => {
  // A script stands in for the editor, so no real one is opened.
  const editor = fileURLToPath(new URL('./fixtures/fake-editor.mjs', import.meta.url));
  const project = realpathSync(mkdtempSync(join(tmpdir(), 'lw-open-')));
  mkdirSync(join(project, 'src'));
  writeFileSync(join(project, 'src/App.tsx'), 'export function App() {\n  return <h1>Old words</h1>;\n}\n');
  const outside = join(realpathSync(mkdtempSync(join(tmpdir(), 'lw-open-outside-'))), 'secret.txt');
  writeFileSync(outside, 'not part of the project');
  const opened = join(project, 'opened.jsonl');
  process.env.FAKE_EDITOR_LOG = opened;
  const other = await startHub(project, { editor });
  const open = async (place) => {
    const response = await fetch(`http://127.0.0.1:${other.port}/api/open`, {
      method: 'POST',
      headers: { 'x-lastword-token': other.token, 'content-type': 'application/json' },
      body: JSON.stringify({ place }),
    });
    return response.json();
  };
  try {
    assert.deepEqual(await open('src/App.tsx:2:14'), { opened: true, place: 'src/App.tsx:2:14', detail: 'fake-editor.mjs' });
    // The hub answers once the editor is started; the stand-in writes its line a moment later.
    for (let i = 0; i < 100 && !(existsSync(opened) && readFileSync(opened, 'utf8').trim()); i++) await new Promise((done) => setTimeout(done, 50));
    assert.deepEqual(JSON.parse(readFileSync(opened, 'utf8').trim()), [`${join(project, 'src/App.tsx')}:2:14`]);

    for (const place of [`${outside}:1:1`, '../secret.txt:1:1', 'src/Missing.tsx:1:1', '']) {
      const refused = await open(place);
      assert.equal(refused.opened, false, place);
    }
    assert.match((await open(`${outside}:1:1`)).detail, /not part of this project/);
    assert.equal(readFileSync(opened, 'utf8').trim().split('\n').length, 1);
    assert.ok(existsSync(outside));
  } finally {
    delete process.env.FAKE_EDITOR_LOG;
    await other.close();
  }
});
