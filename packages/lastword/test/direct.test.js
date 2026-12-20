import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { linkedPackages } from '../dist/core/project.js';
import { hubArguments } from '../dist/hub/ensure.js';
import { startHub } from '../dist/hub/server.js';

/**
 * A hub that may write a retyped text into its file by itself. No agent runs here:
 * what the hub does not write stays "sent", which is how these tests tell the two apart.
 */

const FILES = {
  'src/App.tsx': [
    'import { items } from "./data";',
    'export function App() {',
    '  return (',
    '    <main>',
    '      <h1>Old heading</h1>',
    '      <p>',
    '        A paragraph that runs',
    '        over two lines.',
    '      </p>',
    '      <h2>Second heading</h2>',
    '      <Card title="Card title" />',
    '      <ul>{items.map((item) => <li key={item}>{item}</li>)}</ul>',
    '      <footer>Same words</footer>',
    '      <small>Same words</small>',
    '    </main>',
    '  );',
    '}',
    '',
  ].join('\n'),
  'src/data.ts': "export const items = ['First item', 'Second item'];\nexport const state = 'draft';\nif (state === 'published') console.log(state);\n",
  'src/App.test.tsx': "test('shows it', () => expect(find('Only in a test')).toBeTruthy());\n",
  'content/post.md': '# A post\n\nWords in **Markdown** here.\n',
};

let root;
let hub;
let base;

const call = async (method, path, body) => {
  const response = await fetch(base + path, {
    method,
    headers: { 'x-lastword-token': hub.token, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return response.status === 200 ? response.json() : null;
};
const read = (file) => readFileSync(join(root, file), 'utf8');
const state = async (id) => (await call('GET', '/api/state')).edits.find((edit) => edit.id === id);

/** The stamp of the element that opens with `opening` in a file: where its `<` is. */
const stamp = (file, opening) => {
  const at = read(file).indexOf(opening);
  assert.notEqual(at, -1, `${opening} is in ${file}`);
  const lines = read(file).slice(0, at).split('\n');
  return `${file}:${lines.length}:${lines[lines.length - 1].length + 1}`;
};

let made = 0;
const edit = (before, after, target, more = {}) => ({
  id: `d${++made}`,
  kind: 'text',
  page: '/',
  target: { callers: [], ...target },
  before,
  after,
  reach: 0,
  status: 'pending',
  createdAt: 0,
  updatedAt: 0,
  ...more,
});
const send = async (...edits) => {
  for (const one of edits) await call('POST', '/api/edits', one);
  return call('POST', '/api/send', { ids: edits.map((one) => one.id) });
};

before(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'lw-direct-')));
  mkdirSync(join(root, 'src'));
  mkdirSync(join(root, 'content'));
  hub = await startHub(root, { direct: true });
  base = `http://127.0.0.1:${hub.port}`;
});

beforeEach(async () => {
  for (const [file, content] of Object.entries(FILES)) writeFileSync(join(root, file), content);
  for (const one of (await call('GET', '/api/state')).edits) await call('DELETE', `/api/edits/${one.id}`);
});

after(async () => {
  await hub.close();
});

test('a text written out in the element that shows it goes into the file at once', async () => {
  const change = edit('Old heading', 'New heading', { parent: stamp('src/App.tsx', '<h1>'), tag: 'h1' });
  const answer = await send(change);
  assert.deepEqual([answer.sent, answer.handed], [1, 0]);
  assert.equal(read('src/App.tsx'), FILES['src/App.tsx'].replace('Old heading', 'New heading'));

  const now = await state(change.id);
  assert.deepEqual([now.status, now.confirmedBy, now.direct], ['landed', 'source', true]);
  // Nothing is left for an agent.
  assert.equal((await call('GET', '/api/state')).edits.filter((one) => one.status === 'sent').length, 0);
});

test('the page has the last word on it: what it shows confirms the change or calls it back', async () => {
  const change = edit('Old heading', 'New heading', { parent: stamp('src/App.tsx', '<h1>'), tag: 'h1' });
  await send(change);
  await call('POST', '/api/observe', { id: change.id, shows: 'New heading' });
  assert.equal((await state(change.id)).confirmedBy, 'page');

  const other = edit('Second heading', 'Another heading', { parent: stamp('src/App.tsx', '<h2>'), tag: 'h2' });
  await send(other);
  await call('POST', '/api/observe', { id: other.id, shows: 'Second heading' });
  const failed = await state(other.id);
  assert.equal(failed.status, 'mismatch');
  assert.match(failed.result, /written into the code, but the page did not change/);

  // Sent again, it is for an agent: the file is put back first, and the agent is told what was tried.
  const again = await call('POST', '/api/send', { ids: [other.id] });
  assert.equal(again.handed, 1);
  assert.ok(read('src/App.tsx').includes('<h2>Second heading</h2>'));
  const handed = await state(other.id);
  assert.equal(handed.status, 'sent');
  assert.match(handed.previous, /wrote this into src\/App\.tsx, line 10 .* put back/);
  assert.equal(handed.direct, undefined);
  assert.equal(handed.notWritten, 'the page did not show what was written');
});

test('a note, and a text whose place is not certain, wait for an agent', async () => {
  const source = read('src/App.tsx');
  const note = { ...edit('Old heading', '', { parent: stamp('src/App.tsx', '<h1>'), tag: 'h1' }), kind: 'note', note: 'Make it friendlier' };
  // The same words stand in two places.
  const twice = edit('Same words', 'Other words', { tag: 'div' });
  // The only place that holds them is a test.
  const inTest = edit('Only in a test', 'Changed', { tag: 'div' });
  // Words that are part of the program, though the page shows the same ones.
  const inCode = edit('published', 'Published!', { tag: 'span' });
  // The element the page names is another kind of element in the code: the stamp is stale.
  const stale = edit('Second heading', 'Changed', { parent: stamp('src/App.tsx', '<h1>'), tag: 'h2' });
  // The element shows only words that are written in it, and these are not among them.
  const elsewhere = edit('First item', 'Changed', { parent: stamp('src/App.tsx', '<h1>'), tag: 'h1' });
  // Emptied: what should stand there is for someone to decide.
  const emptied = edit('Old heading', ' ', { parent: stamp('src/App.tsx', '<h1>'), tag: 'h1' });

  const all = [note, twice, inTest, inCode, stale, elsewhere, emptied];
  const answer = await send(...all);
  assert.equal(answer.handed, all.length);
  for (const one of all) assert.equal((await state(one.id)).status, 'sent', `${one.before} waits for an agent`);
  assert.equal(read('src/App.tsx'), source);
  assert.equal(read('src/data.ts'), FILES['src/data.ts']);
  assert.equal(read('src/App.test.tsx'), FILES['src/App.test.tsx']);
});

test('a text that goes to the agent carries why, and the activity says it in plain words', async () => {
  const note = { ...edit('Old heading', '', { parent: stamp('src/App.tsx', '<h1>'), tag: 'h1' }), kind: 'note', note: 'Make it friendlier' };
  const twice = edit('Same words', 'Other words', { tag: 'div' });
  const inTest = edit('Only in a test', 'Changed', { tag: 'div' });
  const stale = edit('Second heading', 'Changed', { parent: stamp('src/App.tsx', '<h1>'), tag: 'h2' });
  const nowhere = edit('Words the code does not hold', 'Changed', { tag: 'div' });
  const across = { ...edit('Retyped across two texts', 'Changed', { tag: 'p' }), kind: 'block' };
  const written = edit('Old heading', 'New heading', { parent: stamp('src/App.tsx', '<h1>'), tag: 'h1' });
  // The hub's activity goes on from the tests before this one.
  const since = (await call('GET', '/api/state')).activity.at(-1)?.id ?? 0;
  await send(note, twice, inTest, stale, nowhere, across, written);

  const why = async (one) => (await state(one.id)).notWritten;
  assert.equal(await why(twice), 'the text is not written in one known place (ambiguous)');
  assert.equal(await why(inTest), 'the only match is in a test or a story');
  assert.equal(await why(stale), 'the code has moved on since the page was rendered');
  assert.equal(await why(nowhere), 'the text is not written in one known place (data)');
  assert.equal(await why(across), 'the change spans more than one text');
  // A note is always the agent's, and what was written needs no reason.
  assert.equal(await why(note), undefined);
  assert.equal(await why(written), undefined);

  // One line for each text that went to the agent, in the person's words: never the dev server's.
  const handed = (await call('GET', '/api/state')).activity.filter((line) => line.kind === 'handed' && line.id > since).map((line) => line.text);
  assert.deepEqual(handed.sort(), [
    '“Only in a test” goes to the agent: these words are written only in a test or a story.',
    '“Retyped across two texts” goes to the agent: the words changed across more than one part of the element.',
    '“Same words” goes to the agent: these words are written in more than one place.',
    '“Second heading” goes to the agent: the code has changed since the page was loaded.',
    '“Words the code does not hold” goes to the agent: these words were not found as they are in the code.',
  ]);

  // Taken back to change it, it waits again with no reason: sent again, it may be written after all.
  await call('POST', '/api/recall', { id: twice.id });
  assert.deepEqual([(await state(twice.id)).status, await why(twice)], ['pending', undefined]);
});

test('a hub that writes nothing itself says so on each text, and leaves the activity alone', async () => {
  const quiet = realpathSync(mkdtempSync(join(tmpdir(), 'lw-quiet-')));
  mkdirSync(join(quiet, 'src'));
  writeFileSync(join(quiet, 'src/App.tsx'), FILES['src/App.tsx']);
  const other = await startHub(quiet);
  try {
    const headers = { 'x-lastword-token': other.token, 'content-type': 'application/json' };
    const talk = (method, path, body) =>
      fetch(`http://127.0.0.1:${other.port}${path}`, { method, headers, body: body && JSON.stringify(body) }).then((response) => response.json());
    await talk('POST', '/api/edits', edit('Old heading', 'New heading', { tag: 'h1' }, { id: 'q1' }));
    await talk('POST', '/api/send', {});
    const seen = await talk('GET', '/api/state');
    const [one] = seen.edits;
    assert.deepEqual([one.status, one.notWritten], ['sent', 'the dev server writes nothing itself']);
    assert.equal(seen.activity.filter((line) => line.kind === 'handed').length, 0);
  } finally {
    await other.close();
  }
});

test('a text that comes from one place in a data file, an attribute or Markdown is written there', async () => {
  const fromData = edit('First item', 'Item number one', { parent: stamp('src/App.tsx', '<li '), tag: 'li' });
  const attribute = edit('Card title', 'A "better" title', { callers: [stamp('src/App.tsx', '<Card')], tag: 'h3' });
  const markdown = edit('Markdown', 'plain text', { tag: 'strong' });
  const answer = await send(fromData, attribute, markdown);
  assert.equal(answer.handed, 0);
  assert.ok(read('src/data.ts').startsWith("export const items = ['Item number one', 'Second item'];"));
  assert.ok(read('src/App.tsx').includes('<Card title="A &quot;better&quot; title" />'));
  assert.equal(read('content/post.md'), '# A post\n\nWords in **plain text** here.\n');
});

test('a page that curls the quotes it is given still shows what was typed', async () => {
  const quoted = edit('Markdown', 'a "quoted" word', { tag: 'strong' });
  const answer = await send(quoted);
  assert.equal(answer.handed, 0);
  assert.equal(read('content/post.md'), '# A post\n\nWords in **a "quoted" word** here.\n');
  // What a Markdown renderer with smart quotes puts on the page.
  await call('POST', '/api/observe', { id: quoted.id, shows: 'a \u201cquoted\u201d word' });
  const seen = await state(quoted.id);
  assert.equal(seen.status, 'landed');
  assert.equal(seen.confirmedBy, 'page');
});

test('several texts in one file are all written, whatever the first does to the lines after it', async () => {
  // The paragraph shrinks from two lines to one, which moves every line below it.
  const paragraph = edit('A paragraph that runs over two lines.', 'Short.', { parent: stamp('src/App.tsx', '<p>'), tag: 'p' });
  const second = edit('Second heading', 'Still found', { parent: stamp('src/App.tsx', '<h2>'), tag: 'h2' });
  const first = edit('Old heading', 'Top', { parent: stamp('src/App.tsx', '<h1>'), tag: 'h1' });
  const answer = await send(paragraph, second, first);
  assert.equal(answer.handed, 0);
  const now = read('src/App.tsx');
  assert.ok(now.includes('<h1>Top</h1>'));
  assert.ok(now.includes('<p>\n        Short.\n      </p>'));
  assert.ok(now.includes('<h2>Still found</h2>'));
});

test('reverting puts the old text back in the file, to the letter', async () => {
  const change = edit('A paragraph that runs over two lines.', 'One two three four five six seven', { parent: stamp('src/App.tsx', '<p>'), tag: 'p' });
  await send(change);
  assert.notEqual(read('src/App.tsx'), FILES['src/App.tsx']);
  const reverse = await call('POST', '/api/revert', { id: change.id, newId: 'back-1' });
  assert.equal(reverse.reverts, change.id);
  const now = await state('back-1');
  assert.deepEqual([now.status, now.direct], ['landed', true]);
  // The same words on the same number of lines: what differs is only where the line was broken.
  assert.equal(read('src/App.tsx').replace(/\s+/g, ' '), FILES['src/App.tsx'].replace(/\s+/g, ' '));
  assert.equal(read('src/App.tsx').split('\n').length, FILES['src/App.tsx'].split('\n').length);
});

test('a file that is reached through a link is not written, nor is one that does not parse', async () => {
  const outside = realpathSync(mkdtempSync(join(tmpdir(), 'lw-outside-')));
  writeFileSync(join(outside, 'Linked.tsx'), 'export const Linked = () => <h4>Linked words</h4>;\n');
  symlinkSync(join(outside, 'Linked.tsx'), join(root, 'src/Linked.tsx'));
  const linked = edit('Linked words', 'Changed', { tag: 'h4' });

  writeFileSync(join(root, 'src/Broken.tsx'), 'export const Broken = () => <h5>Broken words</h5>;\nconst oops = ;\n');
  const broken = edit('Broken words', 'Changed', { parent: 'src/Broken.tsx:1:29', tag: 'h5' });

  const answer = await send(linked, broken);
  assert.equal(answer.handed, 2);
  assert.ok(readFileSync(join(outside, 'Linked.tsx'), 'utf8').includes('Linked words'));
  assert.ok(read('src/Broken.tsx').includes('Broken words'));
});

test('a hub that was not allowed to write leaves every change to an agent', async () => {
  const quiet = realpathSync(mkdtempSync(join(tmpdir(), 'lw-direct-off-')));
  mkdirSync(join(quiet, 'src'));
  writeFileSync(join(quiet, 'src/App.tsx'), 'export const App = () => <h1>Old heading</h1>;\n');
  const other = await startHub(quiet);
  try {
    const headers = { 'x-lastword-token': other.token, 'content-type': 'application/json' };
    const post = (path, body) => fetch(`http://127.0.0.1:${other.port}${path}`, { method: 'POST', headers, body: JSON.stringify(body) }).then((response) => response.json());
    await post('/api/edits', edit('Old heading', 'New heading', { parent: 'src/App.tsx:1:26', tag: 'h1' }, { id: 'q1' }));
    const answer = await post('/api/send', {});
    assert.deepEqual([answer.sent, answer.handed], [1, 1]);
    assert.ok(readFileSync(join(quiet, 'src/App.tsx'), 'utf8').includes('Old heading'));
  } finally {
    await other.close();
  }
});

test('words that a shared package of a monorepo holds as well are not a certain place', async () => {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), 'lw-monorepo-')));
  const put = (file, content) => {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    writeFileSync(join(repo, file), typeof content === 'string' ? content : JSON.stringify(content));
  };
  const got = (file) => readFileSync(join(repo, file), 'utf8');
  /** What a package manager does for a package of the monorepo: a link in node_modules, not a copy. */
  const link = (name, folder) => {
    mkdirSync(dirname(join(repo, 'node_modules', name)), { recursive: true });
    symlinkSync(join(repo, folder), join(repo, 'node_modules', name));
  };
  put('package.json', { private: true, workspaces: ['apps/*', 'packages/*'] });
  // The app's page shows a menu from the shared package. The app holds two of the menu's words once, for other things.
  put('apps/site/package.json', { name: 'site', dependencies: { '@acme/ui': '*', 'some-ui': '^1.0.0' } });
  put('apps/site/src/Page.tsx', 'import { titles } from "./titles";\nexport const Page = () => <Menu title={titles.columns} />;\n');
  put('apps/site/src/titles.ts', "export const titles = { columns: 'Columns' };\n");
  put('apps/site/src/Sync.tsx', 'export const Sync = () => <p><button>Hide</button><button>Close</button></p>;\n');
  put('packages/ui/package.json', { name: '@acme/ui', dependencies: { '@acme/icons': '*' } });
  put('packages/ui/src/Menu.tsx', 'export const Menu = ({ title }) => <div><b>{title}</b><span>Hide</span><Cross /></div>;\n');
  put('packages/icons/package.json', { name: '@acme/icons' });
  put('packages/icons/src/Cross.tsx', 'export const Cross = () => <i>Close</i>;\n');
  link('@acme/ui', 'packages/ui');
  link('@acme/icons', 'packages/icons');
  // "Columns" stands in places a page of this app cannot get it from: a test of the shared package,
  // an app beside this one, a package that is installed and not linked, and a copy of the repository.
  put('packages/ui/src/Menu.test.tsx', "test('shows it', () => expect(find('Columns')).toBeTruthy());\n");
  put('apps/docs/package.json', { name: 'docs' });
  put('apps/docs/src/Page.tsx', 'export const Page = () => <h1>Columns</h1>;\n');
  put('node_modules/some-ui/package.json', { name: 'some-ui' });
  put('node_modules/some-ui/index.js', "export const label = 'Columns';\n");
  put('.worktrees/copy/apps/site/src/titles.ts', "export const titles = { columns: 'Columns' };\n");

  const site = join(repo, 'apps/site');
  assert.deepEqual(linkedPackages(site).sort(), [join(repo, 'packages/icons'), join(repo, 'packages/ui')]);
  assert.deepEqual(linkedPackages(join(repo, 'apps/docs')), [], 'a project that names no linked package stands alone');

  const other = await startHub(site, { direct: true });
  try {
    const headers = { 'x-lastword-token': other.token, 'content-type': 'application/json' };
    const post = (path, body) => fetch(`http://127.0.0.1:${other.port}${path}`, { method: 'POST', headers, body: JSON.stringify(body) }).then((response) => response.json());
    const now = async (id) => (await fetch(`http://127.0.0.1:${other.port}/api/state`, { headers }).then((response) => response.json())).edits.find((one) => one.id === id);
    const menu = { callers: ['src/Page.tsx:2:27'], tag: 'span' };

    // The menu's own file holds "Hide", and a package the menu uses holds "Close":
    // the one place in the app that holds each is not where this page gets it.
    await post('/api/edits', edit('Hide', 'Conceal', menu, { id: 'm1' }));
    await post('/api/edits', edit('Close', 'Shut', { ...menu, tag: 'i' }, { id: 'm2' }));
    // "Columns" is written once in the app, and in no package the app uses.
    await post('/api/edits', edit('Columns', 'Fields', { ...menu, tag: 'b' }, { id: 'm3' }));
    const answer = await post('/api/send', {});
    assert.deepEqual([answer.sent, answer.handed], [3, 2]);
    assert.deepEqual([(await now('m1')).status, (await now('m2')).status], ['sent', 'sent']);
    // The person is told why, in their words.
    assert.equal((await now('m1')).notWritten, 'a package the project uses holds the same words');
    const told = (await fetch(`http://127.0.0.1:${other.port}/api/state`, { headers }).then((response) => response.json())).activity;
    assert.ok(told.some((line) => line.kind === 'handed' && line.text === '“Hide” goes to the agent: these words are also written in a package the app uses.'));
    assert.equal(got('apps/site/src/Sync.tsx'), 'export const Sync = () => <p><button>Hide</button><button>Close</button></p>;\n');
    assert.deepEqual([(await now('m3')).status, (await now('m3')).direct], ['landed', true]);
    assert.equal(got('apps/site/src/titles.ts'), "export const titles = { columns: 'Fields' };\n");
    assert.equal(got('apps/docs/src/Page.tsx'), 'export const Page = () => <h1>Columns</h1>;\n');

    // Once the shared package no longer holds the words, the app's one place is the only one there is.
    put('packages/ui/src/Menu.tsx', 'export const Menu = ({ title, hide }) => <div><b>{title}</b><span>{hide}</span><Cross /></div>;\n');
    await post('/api/edits', edit('Hide', 'Conceal', menu, { id: 'm4' }));
    const again = await post('/api/send', { ids: ['m4'] });
    assert.deepEqual([again.sent, again.handed], [1, 0]);
    assert.equal(got('apps/site/src/Sync.tsx'), 'export const Sync = () => <p><button>Conceal</button><button>Close</button></p>;\n');
  } finally {
    await other.close();
  }
});

test('other wordings are kept until they are picked from or turned down, across a restart of the hub', async () => {
  const kept = realpathSync(mkdtempSync(join(tmpdir(), 'lw-wordings-')));
  const ask = { id: 'v1', page: '/', target: { callers: [], tag: 'h1' }, text: 'Old heading', count: 3, instruction: 'shorter', surroundings: '' };
  let one = await startHub(kept);
  const talk = (hubNow, method, path, body) =>
    fetch(`http://127.0.0.1:${hubNow.port}${path}`, {
      method,
      headers: { 'x-lastword-token': hubNow.token, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }).then((response) => response.json());
  try {
    await talk(one, 'POST', '/api/variations', ask);
    await talk(one, 'POST', '/api/variations', { ...ask, id: 'v2', text: 'Second heading' });
    // An agent takes both and answers the first.
    await talk(one, 'GET', '/agent/work?agent=a1');
    await talk(one, 'POST', '/agent/variations?agent=a1', { id: 'v1', options: ['Heading', 'Title', 'Top'] });
  } finally {
    await one.close();
  }

  one = await startHub(kept);
  try {
    const { variations } = await talk(one, 'GET', '/api/state');
    const first = variations.find((request) => request.id === 'v1');
    assert.deepEqual([first.status, first.options, first.instruction], ['done', ['Heading', 'Title', 'Top'], 'shorter']);
    // The one that was being written when the hub stopped is asked for again.
    assert.equal(variations.find((request) => request.id === 'v2').status, 'waiting');

    await talk(one, 'DELETE', '/api/variations/v1');
    assert.deepEqual((await talk(one, 'GET', '/api/state')).variations.map((request) => request.id), ['v2']);
  } finally {
    await one.close();
  }
});

test('a project can keep the hub from writing, and pick the agent’s model and effort', () => {
  const saved = { ...process.env };
  for (const name of ['LASTWORD_AGENT', 'LASTWORD_MODEL', 'LASTWORD_EFFORT', 'LASTWORD_DIRECT']) delete process.env[name];
  try {
    assert.deepEqual(hubArguments(), []);
    assert.deepEqual(hubArguments({ direct: false }), ['--direct', 'off']);
    assert.deepEqual(hubArguments({ agent: { model: 'fable', effort: 'high' } }), ['--model', 'fable', '--effort', 'high']);
    process.env.LASTWORD_DIRECT = 'off';
    process.env.LASTWORD_EFFORT = 'low';
    assert.deepEqual(hubArguments(), ['--effort', 'low', '--direct', 'off']);
  } finally {
    process.env = saved;
  }
});
