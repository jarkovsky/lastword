import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { carryStamps } from '../dist/hub/carry.js';
import { stampSource } from '../dist/core/stamp.js';
import { startHub } from '../dist/hub/server.js';
import { folder, runsIn, stampOf, talkTo, until, workOf, writeFiles } from './support.js';

/**
 * The places a note holds of its element, carried across a change of the file that the hub knows whole. Each case
 * that is carried is shown with the nearest one that is not.
 */

const APP = [
  "import { Card } from './Card';",
  '',
  'export function App() {',
  '  return (',
  '    <main>',
  '      <section className="features">',
  '        <h2>Everything you need to succeed</h2>',
  '        <Card />',
  '      </section>',
  '      <section className="activity">',
  '        <h2>Recent activity</h2>',
  '      </section>',
  '    </main>',
  '  );',
  '}',
  '',
].join('\n');

/** What Claude Code made of a note on this heading: an import at the top, and a badge inside the heading, which now takes three lines. */
const BADGED = APP.replace("import { Card } from './Card';", "import { Badge } from './Badge';\nimport { Card } from './Card';").replace(
  '        <h2>Everything you need to succeed</h2>',
  '        <h2>\n          Everything you need to succeed <Badge>New</Badge>\n        </h2>',
);

/** The stamps a file's elements get, in the order they are written: where each one is, as `file:line:column`. */
function stampsOf(code, file = 'src/App.tsx') {
  return [...stampSource(code, { file }).code.matchAll(/<([\w.]+) data-lw="([^"]+)"/g)].map(([, tag, stamp]) => `${tag} ${stamp}`);
}
/** The stamp of the `index`th element named `tag` in a file. */
const stampAt = (code, tag, index = 0) => stampsOf(code).filter((one) => one.startsWith(`${tag} `))[index].slice(tag.length + 1);
const changes = (...list) => new Map(list.map((change) => [change.file, change]));

test('an element that got a line above it and other words is followed to where it is, and so is all that rendered it', () => {
  const chain = [stampAt(APP, 'h2'), stampAt(APP, 'section'), stampAt(APP, 'main'), 'src/main.tsx:8:5'];
  const carried = carryStamps(chain, changes({ file: 'src/App.tsx', from: APP, to: BADGED }));
  // What the stamps of the changed file say.
  assert.deepEqual(carried, [stampAt(BADGED, 'h2'), stampAt(BADGED, 'section'), stampAt(BADGED, 'main'), 'src/main.tsx:8:5']);
  assert.deepEqual(carried, ['src/App.tsx:8:9', 'src/App.tsx:7:7', 'src/App.tsx:6:5', 'src/main.tsx:8:5']);
  // The other heading, which did not change, is followed by its own line.
  assert.deepEqual(carryStamps([stampAt(APP, 'h2', 1)], changes({ file: 'src/App.tsx', from: APP, to: BADGED })), [stampAt(BADGED, 'h2', 1)]);
  // And back again, as when the hub puts the code back.
  assert.deepEqual(carryStamps(carried, changes({ file: 'src/App.tsx', from: BADGED, to: APP })), chain);
});

test('an element that got a twin beside it, which could be either of them, is not followed, and nor is the rest of its chain', () => {
  const chain = [stampAt(APP, 'h2'), stampAt(APP, 'section')];
  const twin = APP.replace('        <h2>Everything you need to succeed</h2>', '        <h2>Everything you need</h2>\n        <h2>To succeed</h2>');
  assert.equal(carryStamps(chain, changes({ file: 'src/App.tsx', from: APP, to: twin })), null);
  // One put before it, the same: which of the two is the note's own is not certain.
  const above = APP.replace('        <h2>Everything you need to succeed</h2>', '        <h2>New</h2>\n        <h2>Everything you need to win</h2>');
  assert.equal(carryStamps(chain, changes({ file: 'src/App.tsx', from: APP, to: above })), null);
});

test('a place that names no element in the file as it was, or one in a file that is gone, is not carried', () => {
  const change = changes({ file: 'src/App.tsx', from: APP, to: BADGED });
  // The heading's line, but not where it opens: the file had other code there than the page showed.
  assert.equal(carryStamps(['src/App.tsx:7:10'], change), null);
  assert.equal(carryStamps(['src/App.tsx:99:1'], change), null);
  assert.equal(carryStamps([stampAt(APP, 'h2')], changes({ file: 'src/App.tsx', from: APP, to: null })), null);
  // A place in a file that did not change stays as it is.
  assert.deepEqual(carryStamps(['src/Card.tsx:3:5'], change), ['src/Card.tsx:3:5']);
});

test('lines that are the same as their neighbours are carried by where they stand, and a file with other line ends as well', () => {
  const list = ['export const List = () => (', '  <ul>', '    <li>One</li>', '    <li>One</li>', '    <li>One</li>', '  </ul>', ');', ''].join('\n');
  const moved = `// Three of the same\n${list}`;
  const file = 'src/List.tsx';
  const at = (code, index) => [...stampSource(code, { file }).code.matchAll(/<li data-lw="([^"]+)"/g)][index][1];
  assert.deepEqual(carryStamps([at(list, 1)], changes({ file, from: list, to: moved })), [at(moved, 1)]);
  // One more of the same, put in among them: no line tells which is which any longer.
  const more = list.replace('    <li>One</li>\n', '    <li>One</li>\n    <li>One</li>\n');
  assert.equal(carryStamps([at(list, 1)], changes({ file, from: list, to: more })), null);
  const crlf = APP.replaceAll('\n', '\r\n');
  const badged = BADGED.replaceAll('\n', '\r\n');
  assert.deepEqual(carryStamps(['src/App.tsx:7:9'], changes({ file: 'src/App.tsx', from: crlf, to: badged })), ['src/App.tsx:8:9']);
});

// The hub with its own agent, which the stand-in plays: the note's places follow what the agent wrote, and what the hub put back.
const claude = fileURLToPath(new URL('./fixtures/fake-claude.mjs', import.meta.url));
let root;
let planFile;
let log;

before(() => {
  root = folder('carry');
  writeFiles(root, { 'src/App.tsx': APP });
  mkdirSync(join(root, '.lastword'), { recursive: true });
  planFile = join(root, '.lastword', 'plan.json');
  log = join(root, '.lastword', 'runs.jsonl');
  process.env.FAKE_CLAUDE_PLAN = planFile;
  process.env.FAKE_CLAUDE_LOG = log;
});

after(() => {
  delete process.env.FAKE_CLAUDE_PLAN;
  delete process.env.FAKE_CLAUDE_LOG;
});

test("a note's places follow what the hub's own agent wrote, and what the hub put back, and the agent is pointed at where its element is now", async () => {
  const hub = await startHub(root, { agent: { command: claude }, direct: true });
  const call = talkTo(hub);
  const note = async (id) => (await call('GET', '/api/state')).edits.find((edit) => edit.id === id);
  const done = (id) => until(async () => (await note(id))?.status === 'landed' && !(await call('GET', '/api/state')).agent.own.running, `${id} to be done`);
  try {
    await until(async () => (await call('GET', '/api/state')).agent.own?.available, 'the stand-in to be found');
    const chain = [stampAt(APP, 'h2'), stampAt(APP, 'section'), stampAt(APP, 'main')];
    // A second note, on the other heading, which the agent does not touch: its places move with the lines all the same.
    const other = [stampAt(APP, 'h2', 1), stampAt(APP, 'section', 1), stampAt(APP, 'main')];
    const pinned = (id, [parent, ...callers], words) => ({
      id,
      kind: 'note',
      page: '/',
      note: words,
      target: { parent, callers, tag: 'h2' },
      before: 'Everything you need to succeed',
      after: '',
      reach: 0,
      status: 'pending',
      createdAt: 0,
      updatedAt: 0,
    });
    await call('POST', '/api/edits', pinned('c1', chain, 'Add a badge that says New'));
    await call('POST', '/api/edits', pinned('c2', other, 'Bolder'));
    writeFileSync(planFile, JSON.stringify({
      mode: 'apply',
      changes: [
        { file: 'src/App.tsx', from: "import { Card } from './Card';", to: "import { Badge } from './Badge';\nimport { Card } from './Card';" },
        { file: 'src/App.tsx', from: '        <h2>Everything you need to succeed</h2>', to: '        <h2>\n          Everything you need to succeed <Badge>New</Badge>\n        </h2>' },
      ],
    }));
    await call('POST', '/api/send', { ids: ['c1'] });
    await done('c1');
    assert.equal(readFileSync(join(root, 'src/App.tsx'), 'utf8'), BADGED);
    const moved = await note('c1');
    assert.deepEqual([moved.target.parent, ...moved.target.callers], [stampAt(BADGED, 'h2'), stampAt(BADGED, 'section'), stampAt(BADGED, 'main')]);
    assert.deepEqual([(await note('c2')).target.parent, ...(await note('c2')).target.callers], [stampAt(BADGED, 'h2', 1), stampAt(BADGED, 'section', 1), stampAt(BADGED, 'main')]);
    // The agent that takes the other note is pointed at where its heading is now.
    writeFileSync(planFile, JSON.stringify({ mode: 'apply' }));
    await call('POST', '/api/send', { ids: ['c2'] });
    await done('c2');
    const handed = workOf(runsIn(log).at(-1)).edits[0];
    assert.equal(handed.element.at, stampAt(BADGED, 'h2', 1));

    // Rejected, the hub puts the code back itself, and the places go back with it.
    const rejected = await call('POST', '/api/reject', { id: 'c1' });
    assert.equal(rejected.direct, true);
    assert.equal(readFileSync(join(root, 'src/App.tsx'), 'utf8'), APP);
    const back = await note('c1');
    assert.deepEqual([back.target.parent, ...back.target.callers], chain);
    assert.deepEqual([(await note('c2')).target.parent, ...(await note('c2')).target.callers], other);
  } finally {
    await hub.close();
  }
});

test("a note's places also follow a retyped text above its element that Last Word wrote itself", async () => {
  const before = 'export const Long = () => (\n  <div>\n    <p>\n      A paragraph that runs\n      over two lines.\n    </p>\n    <h3>Below</h3>\n  </div>\n);\n';
  writeFiles(root, { 'src/Long.tsx': before });
  const hub = await startHub(root, { direct: true });
  const call = talkTo(hub);
  const stamp = (code, tag) => stampOf(code, 'src/Long.tsx', `<${tag}>`);
  const made = { page: '/', reach: 0, status: 'pending', createdAt: 0, updatedAt: 0 };
  try {
    await call('POST', '/api/edits', { ...made, id: 'c3', kind: 'note', note: 'Bolder', target: { parent: stamp(before, 'h3'), callers: [], tag: 'h3' }, before: 'Below', after: '' });
    await call('POST', '/api/edits', { ...made, id: 'c4', kind: 'text', target: { parent: stamp(before, 'p'), callers: [], tag: 'p' }, before: 'A paragraph that runs over two lines.', after: 'Short.' });
    await call('POST', '/api/send', { ids: ['c4'] });
    const { edits } = await call('GET', '/api/state');
    const now = readFileSync(join(root, 'src/Long.tsx'), 'utf8');
    assert.equal(edits.find((edit) => edit.id === 'c4').direct, true);
    assert.notEqual(stamp(now, 'h3'), stamp(before, 'h3'));
    assert.equal(edits.find((edit) => edit.id === 'c3').target.parent, stamp(now, 'h3'));
  } finally {
    await hub.close();
  }
});
