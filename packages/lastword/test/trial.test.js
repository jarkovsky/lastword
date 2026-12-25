import assert from 'node:assert/strict';
import { existsSync, lstatSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { startHub } from '../dist/hub/server.js';
import { TRIAL_GONE_MS } from '../dist/hub/trial.js';
import { CLIP_FRAMES } from '../dist/shared/protocol.js';
import { describeEdit, workMessage } from '../dist/mcp/describe.js';
import { agentWhy, tryWhy } from '../dist/shared/why.js';
import { FILM, clipOf, folder, openStream, talkTo, writeFiles } from './support.js';

// Versions of a note that the hub takes out of the code itself, and puts in again for the person to try, from what
// its own agent wrote for each. A script stands in for Claude Code, and the test takes the place of the page.
const claude = fileURLToPath(new URL('./fixtures/fake-claude.mjs', import.meta.url));
const ORIGINAL = 'export function App() {\n  return <section className="cards"><h2>Plans</h2></section>;\n}\n';
const STYLES = '.cards { display: block; }\n';
const VERSIONS = [
  { says: 'Cards in a 2×2 grid', changes: [{ file: 'src/App.tsx', from: 'className="cards"', to: 'className="cards grid"' }] },
  {
    says: 'One row that scrolls',
    changes: [
      { file: 'src/App.tsx', from: 'className="cards"', to: 'className="cards row"' },
      { file: 'src/styles.css', from: 'display: block;', to: 'display: flex; overflow-x: auto;' },
    ],
  },
  { says: 'A heading that says more', changes: [{ file: 'src/App.tsx', from: '<h2>Plans</h2>', to: '<h2>Our plans</h2>' }] },
];

let hub;
let root;
let log;
let planFile;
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
const turnsSince = (from) => runs().slice(from).map((run) => workOf(run).edits[0].versions);
const plan = (value) => writeFileSync(planFile, JSON.stringify(value));
const editOf = async (id) => (await state()).edits.find((edit) => edit.id === id);
const source = () => readFileSync(join(root, 'src/App.tsx'), 'utf8');
const styles = () => readFileSync(join(root, 'src/styles.css'), 'utf8');
const look = (mark) => ({ html: `<section>${mark}</section>`, width: 300, height: 120, mark });
const settled = (id, check = (edit) => ['landed', 'failed'].includes(edit.status)) =>
  until(async () => {
    const edit = await editOf(id);
    return edit && check(edit) && !(await state()).agent.own.running && edit;
  }, `${id} to settle`);
const asOriginal = () => {
  assert.equal(source(), ORIGINAL);
  assert.equal(styles(), STYLES);
};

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

/** Opens a page's stream of the state, as an open tab does: `name` is the tab's, which a reload keeps. */
const openTab = (name = 'tab-a', page = '/') => openStream(hub, `tab=${name}&page=${encodeURIComponent(page)}`);

/** Does what the page does: once the code holds version `number`, it takes its picture. */
async function shoot(id, number, mark, shows) {
  await until(async () => (await editOf(id))?.versions?.waiting === number, `version ${number} to wait for its picture`);
  assert.match(source() + styles(), shows, `the code holds version ${number} while it is pictured`);
  assert.deepEqual(await call('PUT', `/api/edits/${id}/versions/${number}`, { look: look(mark) }), { ok: true });
}

/** Has versions of a note built and pictured, and waits until they are ready. */
async function built(id, count = 3) {
  plan({ versions: VERSIONS });
  await call('POST', '/api/edits', note(id, count));
  await call('POST', '/api/send', {});
  await shoot(id, 1, 'grid', /cards grid/);
  if (count > 1) await shoot(id, 2, 'row', /cards row[^]*display: flex/);
  if (count > 2) await shoot(id, 3, 'more', /Our plans/);
  return settled(id);
}

const tryIt = (id, version, name = 'tab-a', page = '/') => call('POST', '/api/versions/try', { id, version, tab: name, page });

/** Puts the files back as they were and ends every note, between tests. */
async function clear() {
  for (const edit of (await state()).edits) {
    await call('POST', '/api/versions/keep', { id: edit.id });
    await call('POST', '/api/dismiss', { ids: [edit.id] });
  }
  writeFileSync(join(root, 'src/App.tsx'), ORIGINAL);
  writeFileSync(join(root, 'src/styles.css'), STYLES);
}

async function start() {
  hub = await startHub(root, { agent: { command: claude }, direct: true });
  await until(async () => (await state()).agent.own?.available, 'the stand-in to be found');
  tab = await openTab();
}

before(async () => {
  root = writeFiles(folder('trial'), { 'src/App.tsx': ORIGINAL, 'src/styles.css': STYLES, '.lastword/.keep': '' });
  log = join(root, '.lastword', 'runs.jsonl');
  planFile = join(root, '.lastword', 'plan.json');
  process.env.FAKE_CLAUDE_LOG = log;
  process.env.FAKE_CLAUDE_PLAN = planFile;
  await start();
});

after(async () => {
  tab.abort();
  await hub.close();
  delete process.env.FAKE_CLAUDE_LOG;
  delete process.env.FAKE_CLAUDE_PLAN;
});

test('each version is taken out by the hub once it is pictured: the agent only builds, and the files are as they were after each', async () => {
  const from = runs().length;
  plan({ versions: VERSIONS });
  await call('POST', '/api/edits', note('n1', 3));
  await call('POST', '/api/send', {});
  for (const [number, mark, shows] of [[1, 'grid', /cards grid/], [2, 'row', /cards row[^]*display: flex/], [3, 'more', /Our plans/]]) {
    await shoot('n1', number, mark, shows);
    // Taken out before the next build begins.
    await until(async () => {
      const edit = await editOf('n1');
      return edit.versions.waiting !== number && edit.versions.list.length === number && !edit.versions.dirty;
    }, `version ${number} to be taken out`);
    asOriginal();
  }
  const ready = await settled('n1');
  asOriginal();
  assert.equal(ready.status, 'landed');
  // No turn of the agent's was spent on putting back.
  assert.deepEqual(turnsSince(from), [
    { count: 3, build: 1 },
    { count: 3, build: 2, built: ['Cards in a 2×2 grid'] },
    { count: 3, build: 3, built: ['Cards in a 2×2 grid', 'One row that scrolls'] },
  ]);
  assert.deepEqual(
    ready.versions.list.map((version) => [version.seen, version.kept]),
    [['shown', true], ['shown', true], ['shown', true]],
  );
  // The record of each version is kept beside the note, for a hub started again.
  const record = JSON.parse(readFileSync(join(root, '.lastword/wrote/n1.json'), 'utf8'));
  assert.equal(record.versions.length, 3);
  assert.deepEqual(record.versions[1].wrote.files.map((one) => one.file).sort(), ['src/App.tsx', 'src/styles.css']);
});

test('trying a version puts its code in, trying another swaps it, and 0 takes it out, with no agent', async () => {
  const from = runs().length;
  const tried = await tryIt('n1', 2);
  assert.deepEqual([tried.versions.live, tried.versions.liveIn, tried.status], [2, 'tab-a', 'landed']);
  assert.match(source(), /cards row/);
  assert.match(styles(), /display: flex/);
  const swapped = await tryIt('n1', 1);
  assert.equal(swapped.versions.live, 1);
  assert.match(source(), /cards grid/);
  assert.equal(styles(), STYLES);
  const out = await tryIt('n1', 0);
  assert.equal(out.versions.live, undefined);
  asOriginal();
  assert.equal(runs().length, from);
  const lines = (await state()).activity.map((line) => line.text);
  assert.ok(lines.includes('Put version 2 in the code to try: src/App.tsx, src/styles.css.'));
  assert.ok(lines.some((line) => line.startsWith('Took version 1 out of the code')));
  // A version that looked as before, or is not there, cannot be tried.
  assert.ok((await tryIt('n1', 7)).error);
});

test('a text in a file that holds the version being tried waits for the agent, so that the version can still be taken out; one in another file is written', async () => {
  const text = (id, tag, was, is) => ({ ...note(id), kind: 'text', target: { callers: [], tag }, before: was, after: is, note: undefined, versions: undefined });
  writeFiles(root, { 'src/Other.tsx': 'export const Other = () => <p>Elsewhere</p>;\n' });
  plan({ mode: 'apply' });
  await tryIt('n1', 1);
  await call('POST', '/api/edits', text('t1', 'h2', 'Plans', 'Prices'));
  await call('POST', '/api/edits', text('t2', 'p', 'Elsewhere', 'Somewhere else'));
  await call('POST', '/api/send', { ids: ['t1', 't2'] });
  const waits = await editOf('t1');
  assert.deepEqual([waits.status, waits.direct], ['sent', undefined]);
  assert.match(agentWhy(waits), /a file that holds a version of a note just now/);
  assert.equal((await editOf('t2')).direct, true);
  assert.equal((await tryIt('n1', 0)).versions.live, undefined);
  asOriginal();
  await settled('t1');
  assert.equal(workOf(runs().at(-1)).edits[0].id, 't1');
  await call('POST', '/api/dismiss', { ids: ['t1', 't2'] });
  rmSync(join(root, 'src/Other.tsx'));
});

test('keeping the original takes a version being tried out of the code, and the note goes', async () => {
  await tryIt('n1', 3);
  assert.match(source(), /Our plans/);
  assert.deepEqual(await call('POST', '/api/versions/keep', { id: 'n1' }), { gone: true });
  asOriginal();
  assert.equal(await editOf('n1'), undefined);
  assert.equal(existsSync(join(root, '.lastword/wrote/n1.json')), false);
});

test('"Use this one" on a version being tried leaves exactly that code, and a rejection then puts it back', async () => {
  await built('n2');
  await tryIt('n2', 2);
  const tried = source() + styles();
  const from = runs().length;
  const used = await call('POST', '/api/versions/use', { id: 'n2', version: 2 });
  assert.deepEqual([used.status, used.direct, used.confirmedBy, used.versions.chosen, used.versions.live], ['landed', true, 'source', 2, undefined]);
  assert.equal(used.result, 'Last Word left version 2 in the code, as it was tried: src/App.tsx, src/styles.css.');
  assert.equal(source() + styles(), tried);
  assert.equal(runs().length, from);
  // From here it is a note like any other: rejected, the hub puts back what that version wrote.
  const back = await call('POST', '/api/reject', { id: 'n2' });
  assert.deepEqual([back.undo, back.direct], [true, true]);
  asOriginal();
  assert.equal(runs().length, from);
  await call('POST', '/api/dismiss', { ids: ['n2'] });
});

test('"Use this one" from a picture has the hub put that version in, with no agent', async () => {
  await built('n3');
  const from = runs().length;
  const used = await call('POST', '/api/versions/use', { id: 'n3', version: 3 });
  assert.deepEqual([used.status, used.direct, used.result], ['landed', true, 'Last Word put version 3 in the code: src/App.tsx.']);
  assert.match(source(), /<h2>Our plans<\/h2>/);
  assert.equal(runs().length, from);
  await call('POST', '/api/dismiss', { ids: ['n3'] });
  await clear();
});

test('a file changed underneath a version being tried is left alone: the note says which, and an agent puts it back when asked', async () => {
  await built('n4');
  await tryIt('n4', 1);
  // The person saves the file in their editor meanwhile.
  writeFileSync(join(root, 'src/App.tsx'), source().replace('<h2>Plans</h2>', '<h2>Plans!</h2>'));
  const changed = source();
  const refused = await tryIt('n4', 2);
  assert.equal(source(), changed);
  assert.deepEqual([refused.status, refused.versions.live, refused.versions.dirty], ['failed', 1, true]);
  assert.equal(refused.result, 'Version 1 is still in the code.');
  assert.equal(refused.versions.refused, 'a file changed since the agent wrote it: src/App.tsx');
  // Nothing else is tried, kept or handed out meanwhile.
  assert.ok((await tryIt('n4', 3)).error);
  assert.deepEqual(await call('POST', '/api/versions/keep', { id: 'n4' }), { gone: false });
  // "Put the code back" is the agent's: it is told what was replaced for the version.
  const from = runs().length;
  plan({ versions: VERSIONS });
  await call('POST', '/api/send', { ids: ['n4'] });
  const done = await settled('n4');
  const [run] = runs().slice(from);
  assert.deepEqual(workOf(run).edits[0].versions, { putBack: true });
  assert.deepEqual(workOf(run).edits[0].made, [{ file: 'src/App.tsx', replaced: 'className="cards"', with: 'className="cards grid"' }]);
  assert.equal(source(), ORIGINAL.replace('<h2>Plans</h2>', '<h2>Plans!</h2>'));
  assert.deepEqual([done.status, done.versions.live, done.versions.dirty], ['landed', undefined, undefined]);
  await clear();
});

test('trying is refused while an agent is at work in the code', async () => {
  await built('n5', 2);
  plan({ mode: 'hang' });
  await call('POST', '/api/edits', { ...note('n6', 1), versions: undefined, note: 'Make it blue' });
  await call('POST', '/api/send', { ids: ['n6'] });
  await until(async () => (await editOf('n6'))?.status === 'working', 'the agent to be at work');
  const refused = await tryIt('n5', 1);
  assert.deepEqual([refused.versions.live, refused.versions.refused], [undefined, 'an agent is at work in the code']);
  asOriginal();
  await call('POST', '/api/agent/stop', {});
  await settled('n6', (edit) => edit.status !== 'working');
  await clear();
});

test('a page that leaves for good takes the version out, and one that is loaded again keeps it', async () => {
  await built('n7', 2);
  const other = await openTab('tab-b');
  await tryIt('n7', 1, 'tab-b');
  // A reload: the stream closes, and opens again in the same tab on the same page.
  other.abort();
  await pause(300);
  const again = await openTab('tab-b');
  await pause(TRIAL_GONE_MS + 500);
  assert.equal((await editOf('n7')).versions.live, 1);
  assert.match(source(), /cards grid/);
  // Loaded on another page of the app, the tab has left the version.
  const elsewhere = await openTab('tab-b', '/pricing');
  await until(async () => !(await editOf('n7')).versions.live, 'the version to come out');
  asOriginal();
  elsewhere.abort();
  // Tried again, and the tab closed: once it has been gone for longer than a reload takes, the version comes out.
  await tryIt('n7', 1, 'tab-b');
  assert.match(source(), /cards grid/);
  again.abort();
  await pause(TRIAL_GONE_MS - 2000);
  assert.match(source(), /cards grid/);
  await until(async () => !(await editOf('n7')).versions.live, 'the version to come out', 5000);
  asOriginal();
  await clear();
});

test('a hub that stops takes a version being tried out of the code on its way down', async () => {
  await built('n8', 2);
  await tryIt('n8', 1);
  assert.match(source(), /cards grid/);
  tab.abort();
  await hub.close();
  asOriginal();
  const saved = JSON.parse(readFileSync(join(root, '.lastword/state.json'), 'utf8'));
  assert.equal(saved.edits.find((edit) => edit.id === 'n8').versions.live, undefined);
  await start();
  await clear();
});

/** What a hub killed in the middle of a trial leaves on disk: the version in the code, and its state saying so. */
async function killedWhileTrying(id) {
  await built(id, 2);
  await tryIt(id, 2);
  const left = { state: readFileSync(join(root, '.lastword/state.json'), 'utf8'), app: source(), styles: styles() };
  tab.abort();
  await hub.close();
  writeFileSync(join(root, '.lastword/state.json'), left.state);
  writeFileSync(join(root, 'src/App.tsx'), left.app);
  writeFileSync(join(root, 'src/styles.css'), left.styles);
  assert.match(source(), /cards row/);
}

test('a hub started again after it was killed in the middle of a trial takes the version out first thing', async () => {
  await killedWhileTrying('n9');
  await start();
  asOriginal();
  const edit = await editOf('n9');
  assert.deepEqual([edit.status, edit.versions.live, edit.versions.dirty], ['landed', undefined, undefined]);
  assert.ok((await state()).activity.some((line) => line.text === 'Version 2 was still in the code when the dev server stopped. It was taken out.'));
  await clear();
});

test('a hub started again finds a file of the version changed since: it writes nothing, and says which version and which file', async () => {
  await killedWhileTrying('n10');
  writeFileSync(join(root, 'src/styles.css'), `${styles()}/* saved meanwhile */\n`);
  const app = source();
  const css = styles();
  await start();
  assert.equal(source(), app);
  assert.equal(styles(), css);
  const edit = await editOf('n10');
  assert.deepEqual([edit.status, edit.result, edit.versions.live], ['failed', 'Version 2 is still in the code.', 2]);
  assert.equal(edit.versions.refused, 'a file changed since the agent wrote it: src/styles.css');
  // "Use this one" keeps the code as it is now.
  const used = await call('POST', '/api/versions/use', { id: 'n10', version: 2 });
  assert.deepEqual([used.status, used.result], ['landed', 'Last Word left the code as it is now, with version 2 in it.']);
  assert.equal(styles(), css);
  await call('POST', '/api/dismiss', { ids: ['n10'] });
  await clear();
});

test('versions an agent of the person own built stay pictures: it puts each back, nothing can be tried, and it builds the one used again', async () => {
  const bridge = (method, path, body) => call(method, `${path}${path.includes('?') ? '&' : '?'}agent=bridge`, body);
  /** Waits for work as an agent of the person's own does, so that the hub's own agent leaves it alone. */
  const work = async () => {
    const asked = bridge('GET', '/agent/work?wait=5');
    const got = await asked;
    return got.edits[0];
  };
  const report = (result) => bridge('POST', '/agent/results', { results: [result] });
  await bridge('POST', '/agent/hello');
  const first = work();
  await pause(200);
  await call('POST', '/api/edits', note('n11', 2));
  await call('POST', '/api/send', { ids: ['n11'] });
  for (const [number, says, to] of [[1, 'Cards in a 2×2 grid', 'className="cards grid"'], [2, 'One row that scrolls', 'className="cards row"']]) {
    const build = number === 1 ? await first : await work();
    assert.deepEqual([build.versions.turn, build.versions.list.length + 1], ['build', number]);
    writeFileSync(join(root, 'src/App.tsx'), source().replace('className="cards"', to));
    const reported = report({ id: 'n11', status: 'applied', note: says });
    await until(async () => (await editOf('n11')).versions.waiting === number, 'the picture to be asked for');
    await call('PUT', `/api/edits/n11/versions/${number}`, { look: look(`v${number}`) });
    await reported;
    // The hub did not see what that agent wrote: putting it back is the agent's.
    const back = await work();
    assert.equal(back.versions.turn, 'back');
    writeFileSync(join(root, 'src/App.tsx'), ORIGINAL);
    await report({ id: 'n11', status: 'applied' });
  }
  const ready = await settled('n11');
  assert.equal(ready.status, 'landed');
  assert.deepEqual([ready.versions.list[0].kept, ready.versions.list[0].notKept], [undefined, "the record is not complete: an agent of the person's own worked on the note"]);
  const refused = await tryIt('n11', 1);
  assert.deepEqual([refused.versions.live, refused.versions.refused], [undefined, "the record is not complete: an agent of the person's own worked on the note"]);
  asOriginal();
  // Used, it goes back to that agent, which builds it again.
  const used = await call('POST', '/api/versions/use', { id: 'n11', version: 1 });
  assert.deepEqual([used.status, used.versions.chosen, used.versions.turn, used.notWritten], ['sent', 1, 'use', "the record is not complete: an agent of the person's own worked on the note"]);
  const again = await work();
  assert.deepEqual([again.versions.turn, again.versions.chosen], ['use', 1]);
  await report({ id: 'n11', status: 'applied', note: 'Built version 1 for good.' });
  await bridge('POST', '/agent/bye');
  await call('POST', '/api/dismiss', { ids: ['n11'] });
  await clear();
});

test('two tabs that press "Try it" on two versions of one note close together: the later wins, the other is told by the note, and the code holds one version at a time', async () => {
  await built('n12', 3);
  // What the code is in each state it may be in: as it was, or one version whole.
  const states = [
    ORIGINAL + STYLES,
    ...VERSIONS.map(({ changes }) => {
      let app = ORIGINAL;
      let css = STYLES;
      for (const change of changes) {
        if (change.file === 'src/App.tsx') app = app.replace(change.from, change.to);
        else css = css.replace(change.from, change.to);
      }
      return app + css;
    }),
  ];
  /** Which version the code holds, 0 for none. Anything else, such as part of one, fails the test. */
  const holding = () => {
    const at = states.indexOf(source() + styles());
    assert.notEqual(at, -1, `the code holds one version whole, or none:\n${source()}${styles()}`);
    return at;
  };
  const first = await openTab('tab-c');
  const second = await openTab('tab-d');

  // One a moment after the other: the later wins, and the code holds its version alone.
  const lost = tryIt('n12', 1, 'tab-c');
  const won = tryIt('n12', 2, 'tab-d');
  const [answered, winning] = await Promise.all([lost, won]);
  assert.deepEqual([answered.versions.live, answered.versions.liveIn], [1, 'tab-c'], 'the first is told what it got, then');
  assert.deepEqual([winning.versions.live, winning.versions.liveIn], [2, 'tab-d']);
  assert.equal(holding(), 2);
  // What every page hears: the version in the code, and the tab that tries it, which is not the first.
  const seen = await editOf('n12');
  assert.deepEqual([seen.status, seen.versions.live, seen.versions.liveIn, seen.versions.dirty], ['landed', 2, 'tab-d', true]);

  // The first tab, which has not heard yet, asks for its version to come out, as it does when its card closes or it
  // flips: the version of the other tab stays in.
  const stale = await tryIt('n12', 0, 'tab-c');
  assert.deepEqual([stale.versions.live, stale.versions.liveIn], [2, 'tab-d']);
  assert.equal(holding(), 2);

  // Both press at once, again and again: whatever comes of it, the code holds exactly the version the note says.
  let reads = 0;
  let pressing = true;
  const watch = (async () => {
    while (pressing) {
      holding();
      reads++;
      await pause(1);
    }
  })();
  const asked = [
    [1, 'tab-c'],
    [3, 'tab-d'],
    [2, 'tab-c'],
    [1, 'tab-d'],
    [3, 'tab-c'],
    [0, 'tab-c'],
  ];
  await Promise.all(asked.map(([number, name]) => tryIt('n12', number, name)));
  pressing = false;
  await watch;
  assert.ok(reads > 0);
  const after = await editOf('n12');
  assert.equal(holding(), after.versions.live ?? 0);
  if (after.versions.live) assert.ok(asked.some(([number, name]) => number === after.versions.live && name === after.versions.liveIn), JSON.stringify(after.versions));

  // The tab that lost goes for good: that leaves the other's trial as it is.
  await tryIt('n12', 2, 'tab-d');
  first.abort();
  await pause(TRIAL_GONE_MS + 500);
  assert.deepEqual([(await editOf('n12')).versions.live, holding()], [2, 2]);
  // The tab that tries it takes it out.
  await tryIt('n12', 0, 'tab-d');
  assert.equal(holding(), 0);
  second.abort();
  await clear();
});

/** What `.lastword` holds for a note: its clips, the pictures of its element and of its versions, and the record of what was written for it. */
function keptFor(id) {
  const of = (dir, mine) => (existsSync(join(root, '.lastword', dir)) ? readdirSync(join(root, '.lastword', dir)).filter(mine).map((name) => `${dir}/${name}`) : []);
  return [...of('clips', (name) => name === id), ...of('looks', (name) => name.startsWith(`${id}.`)), ...of('wrote', (name) => name.startsWith(`${id}.`))];
}

/** Sends a note that asks for versions with a clip, and has them built and pictured. Gives the note and its clip as kept. */
async function builtWithClip(id, count = 2) {
  plan({ versions: VERSIONS });
  await call('POST', '/api/edits', note(id, count));
  const { clip } = await call('PUT', `/api/edits/${id}/clip`, { ...clipOf(2), film: FILM });
  assert.equal(clip.frames.length, 2);
  await call('POST', '/api/send', {});
  await shoot(id, 1, 'grid', /cards grid/);
  if (count > 1) await shoot(id, 2, 'row', /cards row[^]*display: flex/);
  return { ready: await settled(id), clip };
}

/** What a run of the stand-in was told before the data, and the data. */
const toldIn = (run) => ({ told: run.prompt.slice(0, run.prompt.lastIndexOf('\n{\n')), edit: workOf(run).edits[0] });
const times = (text, words) => text.split(words).length - 1;
const CLIP_SAID = 'A "clip" is what the person recorded of the page';

test('a note that asks for versions with a clip: each turn that builds has the clip with the request, told once, and the turn that builds the one used has it with what was asked', async () => {
  const from = runs().length;
  const { ready, clip } = await builtWithClip('n13');
  assert.equal(ready.status, 'landed');
  asOriginal();
  const building = runs().slice(from);
  assert.equal(building.length, 2);
  for (const run of building) {
    const { told, edit } = toldIn(run);
    assert.equal(edit.note, 'Try other layouts for the plans');
    assert.deepEqual(edit.clip, { lastedSeconds: clip.seconds, frames: clip.frames.map((frame) => ({ file: frame.file, atSeconds: frame.at })) });
    assert.ok(edit.clip.frames.length <= CLIP_FRAMES);
    for (const frame of edit.clip.frames) assert.ok(existsSync(join(root, frame.file)), frame.file);
    // What a clip is, and what a turn that builds does, are said once each, before the data.
    assert.equal(times(told, CLIP_SAID), 1);
    assert.equal(times(told, 'Build the one "build" numbers now'), 1);
    assert.equal(times(told, '"putBack"'), 0);
    // The film is the person's: no agent is told of it.
    assert.doesNotMatch(JSON.stringify(workOf(run)), /film|webm/i);
  }
  // Kept with the note while its versions are compared.
  assert.deepEqual(ready.clip.frames, clip.frames);
  assert.ok(keptFor('n13').includes('clips/n13'));

  // Used, from a version the hub cannot put in itself any more: an agent builds it again, and has the clip with the request it came with.
  writeFileSync(join(root, 'src/styles.css'), `/* Saved meanwhile. */\n${STYLES}`);
  const used = await call('POST', '/api/versions/use', { id: 'n13', version: 2 });
  assert.equal(used.versions.turn, 'use');
  const done = await settled('n13', (edit) => edit.status === 'landed' && !edit.versions.turn);
  const { told, edit } = toldIn(runs().at(-1));
  assert.equal(edit.note, 'Use version 2: One row that scrolls');
  assert.equal(edit.clip, undefined);
  assert.deepEqual(edit.earlier[0], { person: 'Try other layouts for the plans', clip: { lastedSeconds: clip.seconds, frames: clip.frames.map((frame) => ({ file: frame.file, atSeconds: frame.at })) } });
  assert.equal(times(told, CLIP_SAID), 1);
  assert.equal(times(told, 'Build the version "use" numbers again'), 1);
  assert.equal(times(told, 'Build the one "build" numbers now'), 0);
  assert.equal(done.thread[0].clip.frames.length, 2);

  // Rejected, the hub puts back what its agent wrote: the clip shows code that is gone, and goes, with the record of what was written.
  const rejected = await call('POST', '/api/reject', { id: 'n13' });
  assert.equal(rejected.direct, true);
  assert.equal(readFileSync(join(root, 'src/styles.css'), 'utf8'), `/* Saved meanwhile. */\n${STYLES}`);
  assert.equal(source(), ORIGINAL);
  const left = keptFor('n13');
  assert.ok(!left.some((file) => file.startsWith('clips/') || file.startsWith('wrote/')), left.join(', '));
  // Resolved, nothing of the note is left.
  await call('POST', '/api/dismiss', { ids: ['n13'] });
  assert.deepEqual(keptFor('n13'), []);
  await clear();
});

test('a turn of a note with a clip that puts a version back is handed neither the request nor the clip, and is not told what a clip is', async () => {
  const bridge = (method, path, body) => call(method, `${path}${path.includes('?') ? '&' : '?'}agent=bridge`, body);
  /** What an agent of the person's own reads for its next work: the bridge's own message. */
  const work = async () => {
    const got = await bridge('GET', '/agent/work?wait=5');
    const edits = got.edits.map((edit) => describeEdit(edit, root, root, got.made?.[edit.id]));
    return { edit: edits[0], told: workMessage({ edits, variations: [] }, 0).split('\n{')[0] };
  };
  const report = (result) => bridge('POST', '/agent/results', { results: [result] });
  await bridge('POST', '/agent/hello');
  const first = work();
  await pause(200);
  await call('POST', '/api/edits', note('n14', 2));
  const { clip } = await call('PUT', '/api/edits/n14/clip', { ...clipOf(1), film: FILM });
  await call('POST', '/api/send', { ids: ['n14'] });
  for (const [number, says, to] of [[1, 'Cards in a 2×2 grid', 'className="cards grid"'], [2, 'One row that scrolls', 'className="cards row"']]) {
    const build = number === 1 ? await first : await work();
    assert.equal(build.edit.versions.build, number);
    assert.equal(build.edit.note, 'Try other layouts for the plans');
    assert.equal(build.edit.clip.frames[0].file, clip.frames[0].file);
    assert.equal(times(build.told, CLIP_SAID), 1);
    writeFileSync(join(root, 'src/App.tsx'), source().replace('className="cards"', to));
    const reported = report({ id: 'n14', status: 'applied', note: says });
    await until(async () => (await editOf('n14')).versions.waiting === number, 'the picture to be asked for');
    await call('PUT', `/api/edits/n14/versions/${number}`, { look: look(`v${number}`) });
    await reported;
    const back = await work();
    assert.deepEqual(back.edit.versions, { putBack: true });
    assert.equal('note' in back.edit, false);
    assert.equal('clip' in back.edit, false);
    assert.equal(times(back.told, CLIP_SAID), 0);
    assert.equal(times(back.told, 'A note with "putBack"'), 1);
    writeFileSync(join(root, 'src/App.tsx'), ORIGINAL);
    await report({ id: 'n14', status: 'applied' });
  }
  const ready = await settled('n14');
  // The note is ready to compare, and keeps its clip.
  assert.equal(ready.clip.frames[0].file, clip.frames[0].file);
  await bridge('POST', '/agent/bye');
  // Kept as it was, the original leaves nothing of the note: no clip, no picture of a version, no record.
  assert.deepEqual(await call('POST', '/api/versions/keep', { id: 'n14' }), { gone: true });
  assert.deepEqual(keptFor('n14'), []);
  await clear();
});

test('keeping the original, or clearing a note whose versions are done, leaves no clip, picture or record of it in .lastword', async () => {
  await builtWithClip('n15');
  const before = keptFor('n15');
  assert.ok(['clips/n15', 'looks/n15.1.json', 'looks/n15.2.json', 'wrote/n15.json'].every((file) => before.includes(file)), before.join(', '));
  // Tried, then kept as it was: the version comes out, and the note goes with all it kept.
  await tryIt('n15', 2);
  await call('POST', '/api/versions/keep', { id: 'n15' });
  asOriginal();
  assert.deepEqual(keptFor('n15'), []);

  // A version used, then cleared as done.
  await builtWithClip('n16');
  await call('POST', '/api/versions/use', { id: 'n16', version: 1 });
  assert.match(source(), /cards grid/);
  assert.ok(keptFor('n16').includes('clips/n16'), 'the clip stays while the note does');
  await call('POST', '/api/dismiss', { ids: ['n16'] });
  assert.deepEqual(keptFor('n16'), []);
  await clear();
});

test('a message about the page with a clip, sent while a version is tried, waits, and is handed over with its clip once the version is out', async () => {
  await built('n17', 2);
  assert.equal((await tryIt('n17', 1)).versions.live, 1);
  const from = runs().length;
  const words = 'The band flickers when the page scrolls';
  await call('POST', '/api/edits', { ...note('m17', 0), note: words, versions: undefined, before: '', target: { callers: [], tag: 'page' } });
  const { clip } = await call('PUT', '/api/edits/m17/clip', { ...clipOf(2), film: FILM });
  await call('POST', '/api/send', {});
  // Nothing is handed out while a version may be in the code, to the hub's agent or to one of the person's own.
  await pause(1200);
  assert.equal(runs().length, from);
  assert.equal((await editOf('m17')).status, 'sent');
  assert.deepEqual((await call('GET', '/agent/work?agent=bridge&wait=0')).edits, []);
  assert.match(source(), /cards grid/);
  // Taken out, the trial is over, and the message goes with its clip.
  await tryIt('n17', 0);
  asOriginal();
  const run = await until(() => runs().slice(from).find((one) => one.prompt.includes(words)), 'the message to be handed over');
  const { told, edit } = toldIn(run);
  assert.equal(edit.about, 'the whole page');
  assert.deepEqual(edit.clip.frames.map((frame) => frame.file), clip.frames.map((frame) => frame.file));
  assert.equal(times(told, CLIP_SAID), 1);
  // Answered, a message is over, and its clip goes with it.
  await until(async () => !(await editOf('m17')), 'the message to be answered');
  assert.deepEqual(keptFor('m17'), []);
  await clear();
});

test('a version that is not put in leaves the code as it is, and why it was not lasts until the page tries again or looks at another', async () => {
  await built('n18', 2);
  // The person saves the file in their editor after the versions were built.
  writeFileSync(join(root, 'src/App.tsx'), ORIGINAL.replace('<h2>Plans</h2>', '<h2>Plans!</h2>'));
  const changed = source();
  const refused = await tryIt('n18', 2);
  assert.deepEqual([refused.status, refused.versions.live, refused.versions.dirty], ['landed', undefined, undefined]);
  assert.equal(refused.versions.refused, 'a file changed since the agent wrote it: src/App.tsx');
  assert.equal(source(), changed);
  assert.equal(styles(), STYLES);
  // Another version looked at: the page says so with 0, and the reason goes.
  assert.equal((await tryIt('n18', 0)).versions.refused, undefined);
  assert.equal((await tryIt('n18', 2)).versions.refused, 'a file changed since the agent wrote it: src/App.tsx');
  // Tried again once the file is as it was, the version goes in, and the reason goes with that too.
  writeFileSync(join(root, 'src/App.tsx'), ORIGINAL);
  const tried = await tryIt('n18', 2);
  assert.deepEqual([tried.versions.live, tried.versions.refused], [2, undefined]);
  assert.match(source(), /cards row/);
  await clear();
});

test('a version whose build changed a file that may hold secrets is not put in, and "Try it" says why; the other versions are', async () => {
  const secret = 'API_KEY=sk-live-4f9a1c7e2b';
  const env = `${secret}\nPORT=3000\n`;
  writeFileSync(join(root, '.env'), env);
  try {
    plan({ versions: [{ ...VERSIONS[0], changes: [...VERSIONS[0].changes, { file: '.env', from: 'PORT=3000', to: 'PORT=4000' }] }, VERSIONS[1]] });
    await call('POST', '/api/edits', note('n19', 2));
    await call('POST', '/api/send', {});
    await shoot('n19', 1, 'grid', /cards grid/);
    await shoot('n19', 2, 'row', /cards row[^]*display: flex/);
    const ready = await settled('n19');
    const why = 'the record is not complete: a file that may hold secrets is not kept: .env';
    assert.deepEqual([ready.versions.list[0].notKept, ready.versions.list[1].notKept], [why, undefined]);
    // Its build was put back, by the agent from what it replaced, since the hub keeps no copy of that file.
    asOriginal();
    assert.equal(readFileSync(join(root, '.env'), 'utf8'), env);
    const refused = await tryIt('n19', 1);
    assert.deepEqual([refused.status, refused.versions.live, refused.versions.refused], ['landed', undefined, why]);
    assert.equal(tryWhy(refused), 'Last Word did not put it in the code: .env may hold secrets, so Last Word keeps no copy of it.');
    asOriginal();
    // The nearest case: a version whose build changed no such file goes in.
    const tried = await tryIt('n19', 2);
    assert.deepEqual([tried.versions.live, tried.versions.refused], [2, undefined]);
    assert.match(source(), /cards row/);
    // Nothing Last Word keeps holds what the file holds.
    const holding = (dir) =>
      readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        if (lstatSync(path).isDirectory()) return holding(path);
        return readFileSync(path).includes(secret) ? [path] : [];
      });
    assert.deepEqual(holding(join(root, '.lastword')), []);
    await clear();
  } finally {
    rmSync(join(root, '.env'), { force: true });
  }
});
