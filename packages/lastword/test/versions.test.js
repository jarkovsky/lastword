import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { planSwap } from '../dist/hub/restore.js';
import { verdict } from '../dist/mcp/messages.js';
import { filesOf, saidSoFar } from '../dist/hub/said.js';
import { agentHub, folder, linkPackage, openStream, pause, until, workOf, writeFiles } from './support.js';

// Versions of a note: an agent says them and changes no file, and the hub puts one at a time in the code. Claude Code
// is never started here: a script stands in for it, and the test takes the place of the page.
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
  {
    says: 'A badge of its own',
    changes: [
      { file: 'src/App.tsx', from: '<h2>Plans</h2>', to: '<h2>Plans</h2><Badge />' },
      { file: 'src/parts/Badge.tsx', from: '', to: 'export const Badge = () => <b>new</b>;\n' },
    ],
  },
];
/** What the page is told of each. */
const LISTED = [{ says: VERSIONS[0].says }, { says: VERSIONS[1].says, styles: true }, { says: VERSIONS[2].says }];

const root = writeFiles(folder('versions'), { 'src/App.tsx': ORIGINAL, 'src/styles.css': STYLES, '.env': 'KEY=1\n' });
const agent = await agentHub(root, { direct: true });
const { call, state, editOf, plan, runs, settled } = agent;
const source = () => readFileSync(join(root, 'src/App.tsx'), 'utf8');
const styles = () => readFileSync(join(root, 'src/styles.css'), 'utf8');
const badge = () => existsSync(join(root, 'src/parts/Badge.tsx'));
const asOriginal = () => {
  assert.equal(source(), ORIGINAL);
  assert.equal(styles(), STYLES);
  assert.equal(existsSync(join(root, 'src/parts')), false, 'the folder a version made is gone with it');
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
const openTab = (name = 'tab-a', page = '/') => openStream(agent.hub, `tab=${name}&page=${encodeURIComponent(page)}`);
let tab = await openTab();

/** Has versions of a note said, and waits until they are there to compare. */
async function made(id, count = 3, versions = VERSIONS) {
  plan({ versions });
  await call('POST', '/api/edits', note(id, count));
  await call('POST', '/api/send', {});
  return settled(id);
}

const show = (id, version, name = 'tab-a', page = '/') => call('POST', '/api/versions/show', { id, version, tab: name, page });

/** Puts the files back as they were and ends every note, between tests. */
async function clear() {
  for (const edit of (await state()).edits) {
    await call('POST', '/api/versions/keep', { id: edit.id });
    await call('POST', '/api/dismiss', { ids: [edit.id] });
    await call('DELETE', `/api/edits/${edit.id}`);
  }
  writeFileSync(join(root, 'src/App.tsx'), ORIGINAL);
  writeFileSync(join(root, 'src/styles.css'), STYLES);
  rmSync(join(root, 'src/parts'), { recursive: true, force: true });
}

async function start() {
  await agent.start();
  tab = await openTab();
}

after(async () => {
  tab.abort();
  await agent.close();
});

test('versions are said in one run that can change no file, and the code stays as it was', async () => {
  const from = runs().length;
  const edit = await made('n1');
  assert.equal(runs().length, from + 1, 'one run for all of them');
  const [run] = runs().slice(from);
  assert.equal(run.args[run.args.indexOf('--tools') + 1], 'Read,Grep,Glob');
  // Its mode is the one of every run, not the person's own, which may ask nothing of a read outside the project.
  assert.equal(run.args[run.args.indexOf('--permission-mode') + 1], 'acceptEdits');
  // It reads no file that may hold secrets either.
  assert.ok(JSON.parse(run.args[run.args.indexOf('--settings') + 1]).permissions.deny.includes('Read(**/.env)'));
  assert.ok(run.args.includes('--include-partial-messages') && run.args.includes('--no-session-persistence'));
  assert.equal(run.args[run.args.indexOf('--effort') + 1], 'low');
  const work = workOf(run);
  assert.deepEqual(work.edits[0].versions, { count: 3 });
  assert.deepEqual(Object.keys(work.code), ['src/App.tsx', 'src/styles.css'], 'the element\'s file and the style sheet that names its class are handed over');
  assert.match(run.prompt, /Change no file for it/);
  asOriginal();
  assert.equal(edit.status, 'landed');
  assert.deepEqual(edit.versions, { count: 3, list: LISTED });
  assert.equal(edit.result, 'Versions to compare: 1. Cards in a 2×2 grid 2. One row that scrolls 3. A badge of its own');
  await clear();
});

test('flipping puts one version in the code in place of another, and the original comes back byte for byte', async () => {
  await made('n2');
  assert.equal((await show('n2', 1)).versions.live, 1);
  assert.match(source(), /cards grid/);
  assert.equal(styles(), STYLES);

  assert.equal((await show('n2', 2)).versions.live, 2);
  assert.match(source(), /className="cards row"/);
  assert.match(styles(), /overflow-x: auto/);

  // A version with a file of its own, in a folder that was not there.
  assert.equal((await show('n2', 3)).versions.live, 3);
  assert.match(source(), /<Badge \/>/);
  assert.equal(styles(), STYLES, 'the style sheet of the version before is as it was');
  assert.equal(badge(), true);

  const back = await show('n2', 0);
  assert.equal(back.versions.live, undefined);
  asOriginal();
  assert.equal((await state()).activity.some((line) => /Put version/.test(line.text)), false, 'a flip is not a line of the activity');
  await clear();
});

test('a version can be looked at while the others are still being said', async () => {
  plan({ versions: VERSIONS, hangAt: 3 });
  await call('POST', '/api/edits', note('n3', 3));
  await call('POST', '/api/send', {});
  await until(async () => (await editOf('n3'))?.versions.list.length === 2, 'two versions to be said');
  assert.equal((await editOf('n3')).status, 'working');
  assert.equal((await show('n3', 2)).versions.live, 2);
  assert.match(styles(), /overflow-x: auto/);

  // Stopped, what was said stays to compare, and the one in the code stays in.
  await call('POST', '/api/recall', { id: 'n3' });
  const stopped = await settled('n3');
  assert.deepEqual([stopped.status, stopped.versions.list.length, stopped.versions.live], ['landed', 2, 2]);
  assert.deepEqual(await call('POST', '/api/versions/keep', { id: 'n3' }), { gone: true });
  asOriginal();
  await clear();
});

test('a version said while another is in the code is made from the code without it', async () => {
  plan({ versions: [VERSIONS[2], VERSIONS[1], VERSIONS[0]], delay: 250 });
  await call('POST', '/api/edits', note('n3b', 3));
  await call('POST', '/api/send', {});
  await until(async () => (await editOf('n3b'))?.versions.list.length === 1, 'the first version to be said');
  // The one with a file and a folder of its own goes in while the others are still on their way.
  assert.equal((await show('n3b', 1)).versions.live, 1);
  assert.equal(badge(), true);
  const done = await settled('n3b');
  assert.deepEqual(done.versions.list, [LISTED[2], LISTED[1], LISTED[0]]);
  assert.equal(done.versions.live, 1, 'it stays in while the agent ends');
  assert.equal((await show('n3b', 2)).versions.live, 2);
  assert.equal(source(), ORIGINAL.replace('className="cards"', 'className="cards row"'), 'made from the original, not from version 1');
  assert.equal(badge(), false);
  assert.equal((await show('n3b', 1)).versions.live, 1);
  assert.equal(badge(), true, 'its folder is made again');
  await show('n3b', 0);
  asOriginal();
  plan({});
  await clear();
});

test('"Use this one" leaves the version in the code, with no agent, and a rejection puts the code back', async () => {
  await made('n4');
  const from = runs().length;
  await show('n4', 1);
  const used = await call('POST', '/api/versions/use', { id: 'n4', version: 2 });
  assert.deepEqual([used.status, used.direct, used.note, used.versions.chosen, used.versions.live], ['landed', true, 'Use version 2: One row that scrolls', 2, undefined]);
  assert.equal(used.result, 'Version 2 is in the code: src/App.tsx, src/styles.css.');
  assert.match(source(), /className="cards row"/);
  assert.match(styles(), /overflow-x: auto/);

  const rejected = await call('POST', '/api/reject', { id: 'n4' });
  assert.equal(rejected.direct, true);
  asOriginal();
  assert.equal(runs().length, from, 'no agent was started for any of it');
  await clear();
});

test('keeping the original ends the note with the code as it was', async () => {
  await made('n5');
  await show('n5', 3);
  assert.deepEqual(await call('POST', '/api/versions/keep', { id: 'n5' }), { gone: true });
  asOriginal();
  assert.equal(await editOf('n5'), undefined);
  assert.equal(existsSync(join(root, '.lastword/wrote/n5.json')), false);
});

test('a version whose change does not fit the code is not offered, and the others are', async () => {
  const twice = { says: 'Says a text that is not there', changes: [{ file: 'src/App.tsx', from: 'className="plans"', to: 'className="x"' }] };
  const secret = { says: 'Reads the keys', changes: [{ file: '.env', from: 'KEY=1', to: 'KEY=2' }] };
  const edit = await made('n6', 3, [twice, VERSIONS[0], secret]);
  assert.deepEqual(edit.versions.list.map((version) => version.notKept), [{ code: 'does-not-fit', file: 'src/App.tsx' }, undefined, { code: 'secret', file: '.env' }]);
  assert.equal(edit.status, 'landed');
  // Asked for all the same, it is tried again, and the version in the code stays.
  assert.equal((await show('n6', 2)).versions.live, 2);
  const refused = await show('n6', 1);
  assert.deepEqual([refused.versions.live, refused.versions.refused], [2, { code: 'does-not-fit', file: 'src/App.tsx' }]);
  assert.deepEqual(await show('n6', 4), { error: 'Only a version that is there to compare can be shown.' });
  await clear();

  const none = await made('n7', 2, [twice, secret]);
  assert.deepEqual([none.status, none.result], ['failed', 'None of the versions fits the code as it is. The code is as it was.']);
  asOriginal();
  await clear();
});

test('versions that do not fit the code are asked for once more, with the reason, while the others can be looked at', async () => {
  const misses = { says: 'One row that scrolls', changes: [{ file: 'src/App.tsx', from: 'className="plans"', to: 'className="row"' }] };
  const from = runs().length;
  plan({ versions: [misses, VERSIONS[0], VERSIONS[2]], again: [VERSIONS[1]], delay: 150 });
  await call('POST', '/api/edits', note('n20', 3));
  await call('POST', '/api/send', {});
  await until(async () => (await editOf('n20')).versions.list.length === 2, 'the version that fits');
  assert.equal((await show('n20', 2)).versions.live, 2);
  await until(async () => (await editOf('n20')).versions.again, 'the first to be asked for again');
  assert.deepEqual((await editOf('n20')).versions.again, [1]);

  const edit = await settled('n20');
  assert.deepEqual(edit.versions.list, [LISTED[1], LISTED[0], LISTED[2]]);
  assert.deepEqual([edit.status, edit.versions.again, edit.versions.live], ['landed', undefined, 2]);
  assert.equal(runs().length, from + 2);
  const run = runs().at(-1);
  const work = workOf(run);
  assert.deepEqual(work.edits[0].versions, { count: 1, missed: [{ why: 'what it replaces in src/App.tsx does not stand there exactly once', ...misses }] });
  assert.match(run.prompt, /Say each of these once more/);
  assert.equal(work.code['src/App.tsx'], ORIGINAL, 'the code is handed over without the version that is in it');
  assert.equal((await show('n20', 1)).versions.live, 1);
  assert.match(source(), /cards row/);
  await clear();

  // Once is all: the same answer is not asked for a third time.
  const same = await made('n21', 2, [misses, VERSIONS[0]]);
  assert.deepEqual(same.versions.list.map((version) => version.notKept?.code), ['does-not-fit', undefined]);
  assert.equal(runs().length, from + 4);
  await clear();

  // Stopped meanwhile, the others are there to compare.
  plan({ versions: [misses, VERSIONS[0]], hangAgain: true });
  await call('POST', '/api/edits', note('n22', 2));
  await call('POST', '/api/send', {});
  await until(async () => (await editOf('n22')).versions.again && runs().length === from + 6, 'the second run');
  await call('POST', '/api/recall', { id: 'n22' });
  const stopped = await settled('n22');
  assert.deepEqual([stopped.status, stopped.versions.again, stopped.versions.list.map((version) => !version.notKept)], ['landed', undefined, [false, true]]);
  await clear();
});

test('a version says what it reaches besides the element, and the page says when it does not run', async () => {
  // The heading is only in the element. The badge is used in another file too, once the person has made one.
  writeFiles(root, { 'src/parts/Badge.tsx': 'export const Badge = () => <b>new</b>;\n', 'src/Team.tsx': "import { Badge } from './parts/Badge';\nexport const Team = () => <p><Badge /></p>;\n" });
  const bold = { says: 'A bold badge', changes: [{ file: 'src/parts/Badge.tsx', from: '<b>new</b>', to: '<b className="bold">new</b>' }] };
  const edit = await made('n23', 2, [VERSIONS[0], bold]);
  assert.deepEqual(edit.versions.list.map((version) => version.reach), [undefined, [{ component: 'Badge', places: 1 }]]);

  const ran = (version, broken) => call('POST', '/api/versions/ran', { id: 'n23', version, broken });
  await show('n23', 1);
  await ran(1, 'x is not defined');
  // Only the page that shows a version can tell.
  await ran(2, 'x is not defined');
  assert.deepEqual((await editOf('n23')).versions.list.map((version) => version.broken), ['x is not defined', undefined]);
  await show('n23', 2);
  assert.equal((await editOf('n23')).versions.list[0].broken, 'x is not defined', 'the mark stays when the person flips on');
  await show('n23', 1);
  await ran(1);
  assert.equal((await editOf('n23')).versions.list[0].broken, undefined);
  await show('n23', 0);
  rmSync(join(root, 'src/Team.tsx'));
  await clear();
});

test('a version follows a change the person made to its file since, when what it replaces still stands', async () => {
  await made('n8', 2);
  const edited = `// saved by the person meanwhile\n${ORIGINAL}`;
  writeFileSync(join(root, 'src/App.tsx'), edited);
  assert.equal((await show('n8', 1)).versions.live, 1);
  assert.equal(source(), edited.replace('className="cards"', 'className="cards grid"'));
  // The other one is made again too, once the first is out.
  assert.equal((await show('n8', 2)).versions.live, 2);
  assert.equal(source(), edited.replace('className="cards"', 'className="cards row"'));
  await show('n8', 0);
  assert.equal(source(), edited, 'what the person saved is kept');

  // What it replaces is gone: it is not put in, and says why.
  writeFileSync(join(root, 'src/App.tsx'), edited.replace('className="cards"', 'className="plans"'));
  const refused = await show('n8', 1);
  assert.deepEqual([refused.versions.live, refused.versions.refused, refused.versions.list[0].notKept], [undefined, { code: 'does-not-fit', file: 'src/App.tsx' }, { code: 'does-not-fit', file: 'src/App.tsx' }]);
  await clear();
});

test('a file changed under the version in the code is left alone, and the note says which', async () => {
  await made('n9', 2);
  await show('n9', 2);
  const saved = `${styles()}/* saved meanwhile */\n`;
  writeFileSync(join(root, 'src/styles.css'), saved);
  const app = source();
  const stuck = await show('n9', 1);
  assert.deepEqual([stuck.status, stuck.result, stuck.versions.live], ['failed', 'Version 2 is still in the code.', 2]);
  assert.deepEqual(stuck.versions.refused, { code: 'changed-since', file: 'src/styles.css' });
  assert.equal(source(), app, 'nothing was written');
  assert.equal(styles(), saved);
  // "Use this one" keeps the code as it is now.
  const used = await call('POST', '/api/versions/use', { id: 'n9', version: 2 });
  assert.deepEqual([used.status, used.result], ['landed', 'Last Word left the code as it is now, with version 2 in it.']);
  assert.equal(styles(), saved);
  await clear();
});

test('a hub that stops takes the version out on its way down, and one that was killed when it starts again', async () => {
  await made('n10', 2);
  await show('n10', 1);
  tab.abort();
  await agent.close();
  asOriginal();
  await start();
  assert.equal((await editOf('n10')).versions.live, undefined);

  // Killed after a flip, before it had saved its state: that names no version, and the files hold the second.
  await agent.editOf('n10');
  const kept = ['.lastword/state.json', '.lastword/live.json', 'src/App.tsx', 'src/styles.css'];
  const state0 = readFileSync(join(root, kept[0]), 'utf8');
  await show('n10', 1);
  await show('n10', 2);
  const left = kept.map((file) => readFileSync(join(root, file), 'utf8'));
  tab.abort();
  await agent.close();
  kept.forEach((file, index) => writeFileSync(join(root, file), index ? left[index] : state0));
  await start();
  asOriginal();
  const edit = await editOf('n10');
  assert.deepEqual([edit.status, edit.versions.live], ['landed', undefined]);
  assert.equal(existsSync(join(root, '.lastword/live.json')), false);
  assert.ok((await state()).activity.some((line) => line.text === 'Version 2 was still in the code when the dev server stopped. It was taken out.'));
  await clear();
});

test('a page that leaves takes the version out, and one loaded again keeps it', async () => {
  agent.hub.trial.goneMs = 300;
  await made('n11', 2);
  await show('n11', 1);
  // Loaded again: the stream closes and opens within the grace.
  tab.abort();
  await pause(100);
  tab = await openTab();
  await pause(400);
  assert.match(source(), /cards grid/);
  tab.abort();
  await until(() => source() === ORIGINAL, 'the version to come out once its page is gone');
  tab = await openTab();
  agent.hub.trial.goneMs = 8000;
  await clear();
});

test('while a version is in the code nothing else is handed out, and a text in its file waits', async () => {
  await made('n12', 2);
  await show('n12', 1);
  const from = runs().length;
  await call('POST', '/api/edits', { ...note('m1', 0), versions: undefined, target: { callers: [], tag: 'page' }, note: 'Make the page calmer' });
  await call('POST', '/api/send', { ids: ['m1'] });
  await pause(900);
  assert.equal(runs().length, from, 'the message waits');
  await show('n12', 0);
  await until(() => runs().length === from + 1, 'the message to go out once the version is out');
  await agent.settled('n12');
  await clear();
});

test("an agent of the person's own says the versions in its report, and changes no file", async () => {
  plan({ mode: 'hang' });
  await call('POST', '/api/edits', note('n13', 2));
  await call('POST', '/api/agent/stop', {});
  const bridge = (method, path, body) => call(method, `${path}?agent=mine`, body);
  await bridge('POST', '/agent/waiting', { waiting: true });
  await call('POST', '/api/send', {});
  const work = await bridge('GET', '/agent/work');
  assert.equal(work.edits[0].id, 'n13');
  assert.equal(work.edits[0].versions.turn, 'make');
  const reported = await bridge('POST', '/agent/results', { results: [{ id: 'n13', status: 'applied', versions: [VERSIONS[0], { says: 'Not a version' }, VERSIONS[1]] }] });
  assert.deepEqual(reported, { results: [{ id: 'n13', status: 'landed', versions: 1 }] });
  asOriginal();
  assert.equal((await show('n13', 1)).versions.live, 1);
  assert.match(source(), /cards grid/);
  await clear();

  // It hears which do not fit and why, and may say those once more. The page is shown none until then.
  const misses = { says: 'One long column', changes: [{ file: 'src/App.tsx', from: 'className="plans"', to: 'className="column"' }] };
  const says = async (id, versions) => (await bridge('POST', '/agent/results', { results: [{ id, status: 'applied', versions }] })).results[0];
  const takes = async (id, versions) => {
    await call('POST', '/api/edits', note(id, versions.length));
    await call('POST', '/api/send', {});
    await bridge('GET', '/agent/work');
    return says(id, versions);
  };
  const told = await takes('n14', [VERSIONS[0], misses, VERSIONS[2]]);
  assert.deepEqual(told, { id: 'n14', status: 'working', missed: [{ number: 2, why: 'what it replaces in src/App.tsx does not stand there exactly once' }] });
  assert.match(verdict(told), /these do not fit the code: version 2 \(what it replaces in src\/App\.tsx does not stand there exactly once\)\. .* with only them in "versions"/);
  assert.deepEqual((await editOf('n14')).versions.list, []);
  assert.deepEqual(await says('n14', [VERSIONS[1]]), { id: 'n14', status: 'landed', versions: 3 });
  assert.deepEqual((await editOf('n14')).versions.list.map((version) => version.says), [VERSIONS[0].says, VERSIONS[1].says, VERSIONS[2].says]);
  await clear();

  // One that goes on to other work without saying them again leaves the others to compare.
  await takes('n15', [VERSIONS[0], misses]);
  assert.deepEqual((await bridge('GET', '/agent/work')).edits, []);
  assert.deepEqual((await editOf('n15')).versions.list.map((version) => version.notKept?.code), [undefined, 'does-not-fit']);
  await clear();

  // So does one that goes away.
  await takes('n16', [misses, VERSIONS[0]]);
  await bridge('POST', '/agent/bye', {});
  assert.equal((await editOf('n16')).status, 'landed');
  plan({ mode: 'apply' });
  await clear();
});

/** Listens to the hub's writes as a dev server does, and gives what it hears, write by write. */
async function devStream(query) {
  const stop = new AbortController();
  const response = await fetch(`http://127.0.0.1:${agent.hub.port}/dev/events?by=vite${query ?? ''}`, { headers: { 'x-lastword-token': agent.hub.token }, signal: stop.signal });
  const told = [];
  let hello;
  void (async () => {
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream()))
      for (const line of chunk.split('\n')) {
        const said = line.startsWith('data: ') ? JSON.parse(line.slice(6)) : null;
        if (said?.hello) hello = said.hello;
        else if (said) told.push(said);
      }
  })().catch(() => undefined);
  await until(() => hello, 'the hub to greet the dev server');
  return { told, stop, hello };
}
const byFile = ({ files }) => [...files].sort((a, b) => a.file.localeCompare(b.file));

test('a flip is one write to the dev server, with every file of both versions', async () => {
  await made('n14', 3);
  const { told, stop } = await devStream();
  const first = await show('n14', 1);
  const second = await show('n14', 2);
  const third = await show('n14', 3);
  await until(() => told.length === 3, 'three writes to be told');
  assert.deepEqual(told.map(byFile), [
    [{ file: 'src/App.tsx' }],
    [{ file: 'src/App.tsx' }, { file: 'src/styles.css' }],
    [{ file: 'src/App.tsx' }, { file: 'src/parts/Badge.tsx', event: 'add' }, { file: 'src/styles.css' }],
  ]);
  assert.deepEqual([first, second, third].map((edit) => edit.code), told.map((write) => write.number), 'the page is told which write shows it');
  await show('n14', 0);
  await until(() => told.length === 4, 'the write that takes it out');
  assert.deepEqual(byFile(told[3]), [{ file: 'src/App.tsx' }, { file: 'src/parts/Badge.tsx', event: 'unlink' }]);
  stop.abort();
  await clear();
});

test('versions are read out of an answer while it is still being written', () => {
  const answer = JSON.stringify({ versions: [VERSIONS[0], { says: 'With a brace } and a quote " in it', changes: [{ file: 'a.tsx', from: '{ x: "]" }', to: '' }] }, VERSIONS[2]], failed: '' });
  const counts = Array.from({ length: answer.length + 1 }, (_, length) => saidSoFar(answer.slice(0, length)).length);
  assert.deepEqual([...new Set(counts)], [0, 1, 2, 3], 'each version is there once its last brace is, and never before');
  assert.equal(counts.indexOf(1), answer.indexOf('},{') + 1);
  assert.deepEqual(saidSoFar(answer)[1], { says: 'With a brace } and a quote " in it', changes: [{ file: 'a.tsx', from: '{ x: "]" }', to: '' }] });
  assert.deepEqual(saidSoFar('{"versions":[{"says":1,"changes":[]},{"says":"b","changes":[]}]}'), [], 'one that reads as no version ends the list');
});

test('a version is worked out only from changes that fit the code exactly, inside the project', () => {
  const project = writeFiles(folder('said'), { 'src/a.tsx': 'one two one\n', 'src/b.css': '.a{}\n', '.env.local': 'S=1\n', 'node_modules/x/index.js': 'x\n', 'outside.txt': 'o\n' });
  linkPackage(project, 'linked', 'src');
  const why = (changes) => filesOf(project, changes).incomplete;
  assert.deepEqual(filesOf(project, [{ file: 'src/a.tsx', from: 'two', to: '2' }, { file: 'src/a.tsx', from: 'one 2', to: '1 2' }]), {
    files: [{ file: 'src/a.tsx', before: 'one two one\n', after: '1 2 one\n', calls: [{ tool: 'Edit', input: { at: 4, old_string: 'two', new_string: '2' } }, { tool: 'Edit', input: { at: 0, old_string: 'one 2', new_string: '1 2' } }] }],
  });
  assert.deepEqual(filesOf(project, [{ file: 'src/new/c.tsx', from: '', to: 'c\n' }]), {
    files: [{ file: 'src/new/c.tsx', before: null, after: 'c\n', calls: [{ tool: 'Edit', input: { old_string: '', new_string: 'c\n' } }] }],
    dirs: ['src/new'],
  });
  assert.equal(readFileSync(join(project, 'src/a.tsx'), 'utf8'), 'one two one\n', 'nothing is written');
  assert.deepEqual(why([{ file: 'src/a.tsx', from: 'one', to: '1' }]), { code: 'does-not-fit', file: 'src/a.tsx' });
  assert.deepEqual(why([{ file: 'src/a.tsx', from: 'three', to: '3' }]), { code: 'does-not-fit', file: 'src/a.tsx' });
  assert.deepEqual(why([{ file: 'src/gone.tsx', from: 'x', to: 'y' }]), { code: 'does-not-fit', file: 'src/gone.tsx' });
  assert.deepEqual(why([{ file: 'src/b.css', from: '', to: 'x' }]), { code: 'in-the-way', file: 'src/b.css' });
  assert.deepEqual(why([{ file: 'src/a.tsx', from: 'two', to: 'two' }]), { code: 'no-changes' });
  assert.deepEqual(why([]), { code: 'no-changes' });
  assert.deepEqual(why([{ file: '.env.local', from: 'S=1', to: 'S=2' }]), { code: 'secret', file: '.env.local' });
  assert.deepEqual(why([{ file: '../outside.txt', from: 'o', to: 'p' }]), { code: 'not-allowed', file: '../outside.txt' });
  assert.deepEqual(why([{ file: 'node_modules/x/index.js', from: 'x', to: 'y' }]), { code: 'not-allowed', file: 'node_modules/x/index.js' });
  assert.deepEqual(why([{ file: 'node_modules/linked/a.tsx', from: 'two', to: '2' }]), { code: 'not-allowed', file: 'node_modules/linked/a.tsx' });
  assert.deepEqual(filesOf(project, [{ file: join(project, 'src/a.tsx'), from: 'two', to: '2' }]).files[0].file, 'src/a.tsx', 'a path from the root of the disk is taken from the project folder');
});

test('one version is swapped for another in one write', () => {
  const one = { files: [{ file: 'a', before: 'A', after: 'A1' }, { file: 'b', before: 'B', after: 'B1' }] };
  const two = { files: [{ file: 'a', before: 'A', after: 'A2' }, { file: 'new/c', before: null, after: 'C2' }], dirs: ['new'] };
  assert.deepEqual(planSwap(one, two), {
    changes: [{ file: 'a', from: 'A1', to: 'A2' }, { file: 'b', from: 'B1', to: 'B' }, { file: 'new/c', from: null, to: 'C2' }],
    make: ['new'],
    clear: [],
  });
  assert.deepEqual(planSwap(two, one), {
    changes: [{ file: 'a', from: 'A2', to: 'A1' }, { file: 'new/c', from: 'C2', to: null }, { file: 'b', from: 'B', to: 'B1' }],
    make: [],
    clear: ['new'],
  });
  assert.deepEqual(planSwap(two), { changes: [{ file: 'a', from: 'A2', to: 'A' }, { file: 'new/c', from: 'C2', to: null }], make: [], clear: ['new'] });
  // Made from different code, they do not follow one another.
  assert.deepEqual(planSwap(one, { files: [{ file: 'a', before: 'other', after: 'A3' }] }), { ok: false, why: { code: 'changed-since', file: 'a' } });
});
