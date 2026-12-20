import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { startHub } from '../dist/hub/server.js';
import { folder, talkTo, writeFiles } from './support.js';

// Versions of a note, made by the agent the hub runs. Claude Code is never started here: a script stands in for it,
// and the test takes the place of the page, which takes the picture of each version.
const claude = fileURLToPath(new URL('./fixtures/fake-claude.mjs', import.meta.url));
const ORIGINAL = 'export function App() {\n  return <section className="cards"><h2>Plans</h2></section>;\n}\n';
const VERSIONS = [
  { says: 'Cards in a 2×2 grid', changes: [{ file: 'src/App.tsx', from: 'className="cards"', to: 'className="cards grid"' }] },
  { says: 'One row that scrolls', changes: [{ file: 'src/App.tsx', from: 'className="cards"', to: 'className="cards row"' }] },
  { says: 'A heading that says more', changes: [{ file: 'src/App.tsx', from: '<h2>Plans</h2>', to: '<h2>Our plans</h2>' }] },
];

let hub;
let root;
let log;
let planFile;
/** Stands for an open page: while it is there, the hub waits for its pictures. */
let tab;

const call = (method, path, body) => talkTo(hub)(method, path, body);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const state = () => call('GET', '/api/state');
const until = async (check, what, ms = 10_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await pause(40)) {
    const found = await check();
    if (found) return found;
  }
  assert.fail(`timed out waiting for ${what}`);
};
const runs = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []);
const workOf = (run) => JSON.parse(run.prompt.slice(run.prompt.lastIndexOf('\n{\n') + 1));
/** What each run since `from` was asked to do with a note's versions. */
const turnsSince = (from) => runs().slice(from).map((run) => workOf(run).edits[0].versions);
const plan = (value) => writeFileSync(planFile, JSON.stringify(value));
const editOf = async (id) => (await state()).edits.find((edit) => edit.id === id);
const source = () => readFileSync(join(root, 'src/App.tsx'), 'utf8');
const look = (mark) => ({ html: `<section>${mark}</section>`, width: 300, height: 120, mark });
/** Waits until no run is going and the note is as `check` says. */
const settled = (id, check = (edit) => ['landed', 'failed'].includes(edit.status)) =>
  until(async () => {
    const edit = await editOf(id);
    return edit && check(edit) && !(await state()).agent.own.running && edit;
  }, `${id} to settle`);

const note = (id, count) => ({
  id,
  kind: 'note',
  page: '/',
  target: { parent: 'src/App.tsx:2:10', callers: [], tag: 'section' },
  before: 'Plans',
  after: '',
  note: 'Try other layouts for the plans',
  versions: { count },
  reach: 0,
  status: 'pending',
  createdAt: 0,
  updatedAt: 0,
});

/** Opens a page's stream of the state, as an open tab does. */
async function openTab() {
  const stop = new AbortController();
  const response = await fetch(`http://127.0.0.1:${hub.port}/api/events?token=${hub.token}`, { signal: stop.signal });
  void response.body.pipeTo(new WritableStream()).catch(() => undefined);
  return stop;
}

/** Does what the page does: once the code holds version `number`, which `shows` finds in the source, it looks at it. */
async function shoot(id, number, seen, shows) {
  await until(async () => (await editOf(id))?.versions?.waiting === number, `version ${number} to wait for its picture`);
  assert.match(source(), shows, `the code holds version ${number} while it is pictured`);
  assert.deepEqual(await call('PUT', `/api/edits/${id}/versions/${number}`, seen), { ok: true });
}

before(async () => {
  root = writeFiles(folder('versions'), { 'src/App.tsx': ORIGINAL, '.lastword/.keep': '' });
  log = join(root, '.lastword', 'runs.jsonl');
  planFile = join(root, '.lastword', 'plan.json');
  process.env.FAKE_CLAUDE_LOG = log;
  process.env.FAKE_CLAUDE_PLAN = planFile;
  hub = await startHub(root, { agent: { command: claude } });
  await until(async () => (await state()).agent.own?.available, 'the stand-in to be found');
  tab = await openTab();
});

after(async () => {
  tab.abort();
  await hub.close();
  delete process.env.FAKE_CLAUDE_LOG;
  delete process.env.FAKE_CLAUDE_PLAN;
});

test('versions are built, pictured and put back one at a time, and when they are ready the code is as it was', async () => {
  plan({ versions: VERSIONS });
  const from = runs().length;
  await call('POST', '/api/edits', note('n1', 3));
  await call('POST', '/api/send', {});
  await shoot('n1', 1, { look: look('grid') }, /cards grid/);
  // The second looked exactly as the element did before: it is not offered.
  await shoot('n1', 2, { same: true }, /cards row/);
  await shoot('n1', 3, { look: look('more') }, /Our plans/);
  const ready = await settled('n1');

  assert.equal(source(), ORIGINAL);
  assert.deepEqual([ready.status, ready.confirmedBy], ['landed', 'agent']);
  assert.deepEqual(
    ready.versions.list.map((version) => [version.says, version.seen]),
    [['Cards in a 2×2 grid', 'shown'], ['One row that scrolls', 'same'], ['A heading that says more', 'shown']],
  );
  assert.equal(ready.versions.dirty, undefined);
  assert.match(ready.result, /^Versions to compare, each put back since: 1\. Cards in a 2×2 grid 2\. One row that scrolls \(looked as before\) 3\./);

  // In turns: one version is built, then put back before the next, which is told what was built before.
  assert.deepEqual(turnsSince(from), [
    { count: 3, build: 1 },
    { putBack: true },
    { count: 3, build: 2, built: ['Cards in a 2×2 grid'] },
    { putBack: true },
    { count: 3, build: 3, built: ['Cards in a 2×2 grid', 'One row that scrolls'] },
    { putBack: true },
  ]);
  const turns = runs().slice(from);
  // Putting back is told what was replaced for the version in the code, and nothing of the note's request.
  const back = workOf(turns[1]).edits[0];
  assert.deepEqual(back.made, [{ file: 'src/App.tsx', replaced: 'className="cards"', with: 'className="cards grid"' }]);
  assert.equal('note' in back, false);
  assert.match(turns[1].prompt, /A note with "putBack" holds one of its versions in the code/);
  assert.doesNotMatch(turns[1].prompt, /Build the one "build" numbers now/);
  assert.match(turns[2].prompt, /Build the one "build" numbers now: carry out the note in one way that differs in approach/);
  // Each turn goes on in the same conversation.
  assert.ok(turns.slice(1).every((run) => run.args.includes('--resume')));
  // The pictures are for the page: no agent reads them.
  assert.ok(turns.every((run) => !run.prompt.includes('<section>grid</section>')));

  assert.deepEqual((await call('GET', '/api/edits/n1/versions/1')).look, look('grid'));
  assert.equal((await call('GET', '/api/edits/n1/versions/2')).look, null);
  const lines = (await state()).activity.map((line) => `${line.kind}: ${line.text}`);
  assert.ok(lines.includes('start: Building version 2 of 3.'));
  assert.ok(lines.includes('start: Putting the code back as it was before the note.'));
  // Versions leave nothing to turn down: the person keeps the original instead.
  assert.ok((await call('POST', '/api/reject', { id: 'n1' })).error);
});

test('the version the person uses is built again for good, and then goes on like any note', async () => {
  // The one that looked as before is not offered.
  assert.ok((await call('POST', '/api/versions/use', { id: 'n1', version: 2 })).error);
  const from = runs().length;
  const used = await call('POST', '/api/versions/use', { id: 'n1', version: 3 });
  assert.deepEqual([used.status, used.versions.chosen, used.note], ['sent', 3, 'Use version 3: A heading that says more']);
  const done = await settled('n1', (edit) => edit.status === 'landed' && edit.versions.chosen === 3);
  assert.match(source(), /<h2>Our plans<\/h2>/);
  assert.deepEqual([done.confirmedBy, done.result], ['agent', 'Built version 3 for good.']);
  const [run] = runs().slice(from);
  const asked = workOf(run).edits[0];
  assert.deepEqual(asked.versions, { use: 3, built: ['Cards in a 2×2 grid', 'One row that scrolls', 'A heading that says more'] });
  assert.equal(asked.earlier[0].person, 'Try other layouts for the plans');
  assert.match(run.prompt, /A note with "use" was answered with versions the person compared on the page/);

  // Turned down, it is put back like any note.
  assert.equal((await call('POST', '/api/reject', { id: 'n1' })).undo, true);
  await settled('n1', (edit) => edit.status === 'landed' && edit.undo);
  assert.equal(source(), ORIGINAL);
  await call('POST', '/api/dismiss', { ids: ['n1'] });
});

test('keeping the original ends the note with nothing changed, and its pictures go with it', async () => {
  plan({ versions: VERSIONS });
  await call('POST', '/api/edits', note('n2', 2));
  await call('POST', '/api/send', {});
  await shoot('n2', 1, { look: look('grid') }, /cards grid/);
  await shoot('n2', 2, { look: look('row') }, /cards row/);
  await settled('n2');
  assert.ok(readdirSync(join(root, '.lastword/looks')).includes('n2.2.json'));
  await call('POST', '/api/dismiss', { ids: ['n2'] });
  assert.equal(await editOf('n2'), undefined);
  assert.ok(!readdirSync(join(root, '.lastword/looks')).some((name) => name.startsWith('n2.')));
  assert.equal(source(), ORIGINAL);
});

test('a version that cannot be built is put back before anything else, and what was pictured is kept', async () => {
  plan({ versions: VERSIONS, breakAt: 2 });
  const from = runs().length;
  await call('POST', '/api/edits', note('n3', 3));
  await call('POST', '/api/send', {});
  await shoot('n3', 1, { look: look('grid') }, /cards grid/);
  const done = await settled('n3');
  assert.equal(source(), ORIGINAL);
  // The second made a change before it failed: the next turn put that back, and no third was built.
  assert.deepEqual(turnsSince(from), [{ count: 3, build: 1 }, { putBack: true }, { count: 3, build: 2, built: ['Cards in a 2×2 grid'] }, { putBack: true }]);
  assert.deepEqual(workOf(runs().at(-1)).edits[0].made, [{ file: 'src/App.tsx', replaced: 'className="cards"', with: 'className="cards row"' }]);
  assert.equal(done.status, 'landed');
  assert.deepEqual(done.versions.list.map((version) => version.seen), ['shown']);
  assert.match(done.versions.stopped, /^Version 2 could not be built\. It did not hold together\./);
  await call('POST', '/api/dismiss', { ids: ['n3'] });
});

test('a version that cannot be put back leaves the note failed and in the way of nothing else, until it is put back on request', async () => {
  plan({ versions: VERSIONS, failBack: true });
  const from = runs().length;
  await call('POST', '/api/edits', note('n8', 3));
  await call('POST', '/api/send', {});
  await shoot('n8', 1, { look: look('grid') }, /cards grid/);
  const failed = await settled('n8');
  assert.equal(failed.status, 'failed');
  assert.equal(failed.result, 'The code may still hold one of the versions: it could not be put back. The file was changed since.');
  assert.equal(failed.versions.dirty, true);
  assert.match(source(), /cards grid/);
  // It is not thrown away while the code may hold it.
  await call('POST', '/api/dismiss', { ids: ['n8'] });
  assert.ok(await editOf('n8'));
  // Sent again, it is put back, and ends with what was pictured.
  plan({ versions: VERSIONS });
  await call('POST', '/api/send', { ids: ['n8'] });
  const done = await settled('n8');
  assert.equal(source(), ORIGINAL);
  assert.deepEqual(turnsSince(from), [{ count: 3, build: 1 }, { putBack: true }, { putBack: true }]);
  assert.equal(done.status, 'landed');
  assert.equal(done.versions.stopped, 'No more were made after a version could not be put back.');
  await call('POST', '/api/dismiss', { ids: ['n8'] });
  assert.equal(await editOf('n8'), undefined);
});

test('stopping the agent while it builds a version has the code put back, and nothing is offered', async () => {
  plan({ versions: VERSIONS, hangAt: 1 });
  const from = runs().length;
  await call('POST', '/api/edits', note('n4', 2));
  await call('POST', '/api/send', {});
  await until(() => /cards grid/.test(source()) && runs().length > from, 'the first version to be in the code');
  // Nothing else can be done with the note meanwhile: it is not thrown away, nor written over from the page.
  await call('POST', '/api/dismiss', { ids: ['n4'] });
  await call('DELETE', '/api/edits/n4');
  assert.ok(await editOf('n4'));
  plan({ versions: VERSIONS });
  await call('POST', '/api/recall', { id: 'n4' });
  const done = await settled('n4');
  assert.equal(source(), ORIGINAL);
  assert.deepEqual(turnsSince(from), [{ count: 2, build: 1 }, { putBack: true }]);
  assert.deepEqual([done.status, done.result], ['failed', 'Stopped by you. The code is as it was.']);
  const lines = (await state()).activity.map((line) => `${line.kind}: ${line.text}`);
  assert.ok(lines.includes('stopped: Stopped.'));
  // Sent again, the versions are made anew.
  plan({ versions: VERSIONS });
  await call('POST', '/api/send', { ids: ['n4'] });
  await shoot('n4', 1, { look: look('grid') }, /cards grid/);
  await shoot('n4', 2, { look: look('row') }, /cards row/);
  assert.equal((await settled('n4')).versions.list.length, 2);
  assert.equal(source(), ORIGINAL);
  await call('POST', '/api/dismiss', { ids: ['n4'] });
});

test('with no page open there are no pictures: the person is told so, and the code is as it was', async () => {
  tab.abort();
  try {
    plan({ versions: VERSIONS });
    await call('POST', '/api/edits', note('n5', 3));
    await call('POST', '/api/send', {});
    const done = await settled('n5');
    assert.equal(source(), ORIGINAL);
    assert.equal(done.status, 'failed');
    assert.equal(done.result, 'No page took a picture of version 1, so no more were made. Keep the page open while versions are made. The code is as it was.');
    assert.deepEqual(done.versions.list.map((version) => version.seen), ['unseen']);
    await call('POST', '/api/dismiss', { ids: ['n5'] });
  } finally {
    tab = await openTab();
  }
});

test('a dev server that starts again while a version is in the code has an agent put it back first', async () => {
  plan({ versions: VERSIONS, hangAt: 1 });
  await call('POST', '/api/edits', note('n6', 2));
  await call('POST', '/api/send', {});
  await until(() => /cards grid/.test(source()), 'the first version to be in the code');
  tab.abort();
  await hub.close();
  // What the closing hub still had to write is written.
  await pause(500);
  plan({ versions: VERSIONS });
  const from = runs().length;
  hub = await startHub(root, { agent: { command: claude } });
  tab = await openTab();
  await shoot('n6', 1, { look: look('grid') }, /cards grid/);
  await shoot('n6', 2, { look: look('row') }, /cards row/);
  const done = await settled('n6');
  assert.equal(source(), ORIGINAL);
  // The first thing done with the note after the start was putting back what the stopped run had built.
  const turns = turnsSince(from);
  assert.deepEqual(turns[0], { putBack: true });
  const putBack = workOf(runs()[from]).edits[0];
  assert.deepEqual(putBack.made, [{ file: 'src/App.tsx', replaced: 'className="cards"', with: 'className="cards grid"' }]);
  // The run was cut off: the hub cannot be sure it heard of every change, and says so.
  assert.equal(putBack.madeIsIncomplete, true);
  assert.deepEqual(turns.slice(1), [{ count: 2, build: 1 }, { putBack: true }, { count: 2, build: 2, built: ['Cards in a 2×2 grid'] }, { putBack: true }]);
  assert.equal(done.status, 'landed');
});

test('while a version is in the code, nothing else is handed out, and versions are not answered with a second round', async () => {
  plan({ versions: VERSIONS });
  await call('POST', '/api/edits', note('n7', 2));
  await call('POST', '/api/send', {});
  await until(async () => (await editOf('n7'))?.versions?.waiting === 1, 'the first version to wait for its picture');
  // A retyped text sent now waits until the version is put back.
  await call('POST', '/api/edits', { ...note('t1', 2), kind: 'text', versions: undefined, before: 'Plans', after: 'Plans' });
  await call('POST', '/api/send', { ids: ['t1'] });
  await pause(800);
  assert.equal((await editOf('t1')).status, 'sent');
  await call('PUT', '/api/edits/n7/versions/1', { look: look('grid') });
  await shoot('n7', 2, { look: look('row') }, /cards row/);
  await settled('n7');
  await settled('t1', (edit) => edit.status !== 'sent' && edit.status !== 'working');
  // "More like the first" is not a second round: the person uses one, or keeps the original.
  const from = runs().length;
  assert.ok((await call('POST', '/api/follow', { id: 'n7', note: 'More like the first, but tighter' })).error);
  await pause(300);
  assert.equal(runs().length, from);
  assert.equal(source(), ORIGINAL);
  await call('POST', '/api/versions/keep', { id: 'n7' });
  assert.equal(await editOf('n7'), undefined);
});
