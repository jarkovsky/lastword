import assert from 'node:assert/strict';
import { chmodSync, closeSync, linkSync, mkdirSync, openSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { linkedPackages } from '../dist/core/packages.js';
import { hubArguments } from '../dist/hub/ensure.js';
import { startHub } from '../dist/hub/server.js';
import { BEFORE_AFTER, folder, linkPackage, stampOf, talkTo, writeFiles } from './support.js';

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

/** The stamp of the element that opens with `opening` in a file. */
const stamp = (file, opening) => stampOf(read(file), file, opening);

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
  root = folder('direct');
  mkdirSync(join(root, 'src'));
  mkdirSync(join(root, 'content'));
  hub = await startHub(root, { direct: true });
  base = `http://127.0.0.1:${hub.port}`;
});

beforeEach(async () => {
  writeFiles(root, FILES);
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

test('a text is written to a new file that takes the place of the old one whole, so nothing that stops the write leaves half a file', async () => {
  const file = join(root, 'src/App.tsx');
  chmodSync(file, 0o755);
  const old = openSync(file, 'r');
  try {
    assert.equal((await send(edit('Old heading', 'New heading', { parent: stamp('src/App.tsx', '<h1>'), tag: 'h1' }))).handed, 0);
    // Whoever had the file open still reads all of the old one: it was never emptied.
    assert.equal(readFileSync(old, 'utf8'), FILES['src/App.tsx']);
    assert.equal(read('src/App.tsx'), FILES['src/App.tsx'].replace('Old heading', 'New heading'));
    assert.equal(statSync(file).mode & 0o777, 0o755);
    assert.deepEqual(readdirSync(join(root, 'src')).filter((name) => name.includes('lastword')), []);
  } finally {
    closeSync(old);
    chmodSync(file, 0o644);
  }
  // A file with a second name would keep the old words under it, so that one is the agent's.
  const twice = join(root, 'src/Twice.tsx');
  writeFileSync(twice, 'export const Twice = () => <h6>Two names</h6>;\n');
  linkSync(twice, join(folder('second-name'), 'Twice.tsx'));
  assert.equal((await send(edit('Two names', 'Changed', { tag: 'h6' }))).handed, 1);
  assert.ok(read('src/Twice.tsx').includes('Two names'));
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
  assert.deepEqual(handed.notWritten, { code: 'not-shown' });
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
  assert.deepEqual(await why(twice), { code: 'ambiguous' });
  assert.deepEqual(await why(inTest), { code: 'in-test' });
  assert.deepEqual(await why(stale), { code: 'code-changed' });
  assert.deepEqual(await why(nowhere), { code: 'not-found' });
  assert.deepEqual(await why(across), { code: 'across-texts' });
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
  const quiet = writeFiles(folder('quiet'), { 'src/App.tsx': FILES['src/App.tsx'] });
  const other = await startHub(quiet);
  try {
    const talk = talkTo(other);
    await talk('POST', '/api/edits', edit('Old heading', 'New heading', { tag: 'h1' }, { id: 'q1' }));
    await talk('POST', '/api/send', {});
    const seen = await talk('GET', '/api/state');
    const [one] = seen.edits;
    assert.deepEqual([one.status, one.notWritten], ['sent', { code: 'writes-nothing' }]);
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
  const outside = folder('outside');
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
  const quiet = writeFiles(folder('direct-off'), { 'src/App.tsx': 'export const App = () => <h1>Old heading</h1>;\n' });
  const other = await startHub(quiet);
  try {
    const talk = talkTo(other);
    await talk('POST', '/api/edits', edit('Old heading', 'New heading', { parent: 'src/App.tsx:1:26', tag: 'h1' }, { id: 'q1' }));
    const answer = await talk('POST', '/api/send', {});
    assert.deepEqual([answer.sent, answer.handed], [1, 1]);
    assert.ok(readFileSync(join(quiet, 'src/App.tsx'), 'utf8').includes('Old heading'));
  } finally {
    await other.close();
  }
});

test('words that a shared package of a monorepo holds as well are not a certain place', async () => {
  const repo = writeFiles(folder('monorepo'), {
    'package.json': { private: true, workspaces: ['apps/*', 'packages/*'] },
    // The app's page shows a menu from the shared package. The app holds two of the menu's words once, for other things.
    'apps/site/package.json': { name: 'site', dependencies: { '@acme/ui': '*', 'some-ui': '^1.0.0' } },
    'apps/site/src/Page.tsx': 'import { titles } from "./titles";\nexport const Page = () => <Menu title={titles.columns} />;\n',
    'apps/site/src/titles.ts': "export const titles = { columns: 'Columns' };\n",
    'apps/site/src/Sync.tsx': 'export const Sync = () => <p><button>Hide</button><button>Close</button></p>;\n',
    'packages/ui/package.json': { name: '@acme/ui', dependencies: { '@acme/icons': '*' } },
    'packages/ui/src/Menu.tsx': 'export const Menu = ({ title }) => <div><b>{title}</b><span>Hide</span><Cross /></div>;\n',
    'packages/icons/package.json': { name: '@acme/icons' },
    'packages/icons/src/Cross.tsx': 'export const Cross = () => <i>Close</i>;\n',
  });
  linkPackage(repo, '@acme/ui', 'packages/ui');
  linkPackage(repo, '@acme/icons', 'packages/icons');
  // "Columns" stands in places a page of this app cannot get it from: a test of the shared package,
  // an app beside this one, a package that is installed and not linked, and a copy of the repository.
  writeFiles(repo, {
    'packages/ui/src/Menu.test.tsx': "test('shows it', () => expect(find('Columns')).toBeTruthy());\n",
    'apps/docs/package.json': { name: 'docs' },
    'apps/docs/src/Page.tsx': 'export const Page = () => <h1>Columns</h1>;\n',
    'node_modules/some-ui/package.json': { name: 'some-ui' },
    'node_modules/some-ui/index.js': "export const label = 'Columns';\n",
    '.worktrees/copy/apps/site/src/titles.ts': "export const titles = { columns: 'Columns' };\n",
  });
  const got = (file) => readFileSync(join(repo, file), 'utf8');

  const site = join(repo, 'apps/site');
  assert.deepEqual(linkedPackages(site).sort(), [join(repo, 'packages/icons'), join(repo, 'packages/ui')]);
  assert.deepEqual(linkedPackages(join(repo, 'apps/docs')), [], 'a project that names no linked package stands alone');

  const other = await startHub(site, { direct: true });
  try {
    const talk = talkTo(other);
    const post = (path, body) => talk('POST', path, body);
    const now = async (id) => (await talk('GET', '/api/state')).edits.find((one) => one.id === id);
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
    assert.deepEqual((await now('m1')).notWritten, { code: 'in-package' });
    const told = (await talk('GET', '/api/state')).activity;
    assert.ok(told.some((line) => line.kind === 'handed' && line.text === '“Hide” goes to the agent: these words are also written in a package the app uses.'));
    assert.equal(got('apps/site/src/Sync.tsx'), 'export const Sync = () => <p><button>Hide</button><button>Close</button></p>;\n');
    assert.deepEqual([(await now('m3')).status, (await now('m3')).direct], ['landed', true]);
    assert.equal(got('apps/site/src/titles.ts'), "export const titles = { columns: 'Fields' };\n");
    assert.equal(got('apps/docs/src/Page.tsx'), 'export const Page = () => <h1>Columns</h1>;\n');

    // Once the shared package no longer holds the words, the app's one place is the only one there is.
    writeFiles(repo, { 'packages/ui/src/Menu.tsx': 'export const Menu = ({ title, hide }) => <div><b>{title}</b><span>{hide}</span><Cross /></div>;\n' });
    await post('/api/edits', edit('Hide', 'Conceal', menu, { id: 'm4' }));
    const again = await post('/api/send', { ids: ['m4'] });
    assert.deepEqual([again.sent, again.handed], [1, 0]);
    assert.equal(got('apps/site/src/Sync.tsx'), 'export const Sync = () => <p><button>Conceal</button><button>Close</button></p>;\n');
  } finally {
    await other.close();
  }
});

test('words found only by a search are not a certain place when a file the page names was not read, or a JSON file holds them', async () => {
  const title = 'export const Title = ({ words }) => <h1>{words}</h1>;\n';
  const nav = "export const nav = [{ label: 'Pricing' }];\n";
  // A generated file, too large to be read. The page gets its heading there.
  const huge = `${title}export const more = { heading: 'Pricing' };\n${'// generated\n'.repeat(50_000)}`;
  const root = writeFiles(folder('unread'), { 'src/title.tsx': huge, 'src/nav.ts': nav });
  const own = await startHub(root, { direct: true });
  const ask = talkTo(own);
  const got = (file) => readFileSync(join(root, file), 'utf8');
  const shown = { parent: stampOf(title, 'src/title.tsx', '<h1>'), tag: 'h1' };
  /** Sends the heading retyped, and gives why it was not written, or null when it was. */
  const retyped = async (before, after) => {
    const change = edit(before, after, shown);
    await ask('POST', '/api/edits', change);
    await ask('POST', '/api/send', { ids: [change.id] });
    const now = (await ask('GET', '/api/state')).edits.find((one) => one.id === change.id);
    return now.status === 'landed' ? null : now.notWritten;
  };
  try {
    assert.deepEqual(await retyped('Pricing', 'Plans'), { code: 'unread' });
    // Read, the file holds the words nowhere: but the app's messages do, and the page may show those.
    writeFiles(root, { 'src/title.tsx': title, 'public/locales/en.json': { nav: { title: ['Pricing'] } } });
    assert.deepEqual(await retyped('Pricing', 'Plans'), { code: 'in-json' });
    assert.equal(got('src/nav.ts'), nav);
    // With neither, the one place left is certain.
    writeFiles(root, { 'public/locales/en.json': { nav: { title: ['Pricing plans'] } } });
    assert.equal(await retyped('Pricing', 'Plans'), null);
    assert.equal(got('src/nav.ts'), nav.replace('Pricing', 'Plans'));
  } finally {
    await own.close();
  }
});

/**
 * A monorepo whose app shows rows that a page hands a component, and a shared package
 * that holds the same sentences in an unrelated object. Returns a hub for the app.
 */
async function rowsApp() {
  const repo = writeFiles(folder('traced'), {
    'package.json': { private: true, workspaces: ['apps/*', 'packages/*'] },
    'apps/site/package.json': { name: 'site', dependencies: { '@acme/pricing': '*', '@acme/ui': '*' } },
    'apps/site/src/before-after.tsx': BEFORE_AFTER,
    'apps/site/src/home-page.tsx': [
      "import { Panel } from '@acme/ui';",
      "import { BeforeAfter } from './before-after';",
      'const pains = [',
      "  { before: 'Every month starts with the same manual exports.', after: 'Data that updates automatically.' },",
      '];',
      "const gains = [...more, { before: 'Nobody is sure the figures are right.', after: 'Numbers you can trust.' }];",
      "const menu = [{ label: 'Settings' }];",
      'function Shell({ menu, children }) {',
      '  return <div><nav>{menu.map((item) => <a key={item.label}>{item.label}</a>)}</nav>{children}</div>;',
      '}',
      'export function HomePage() {',
      '  return (',
      '    <Shell menu={menu}>',
      '      <BeforeAfter rows={pains} afterLabel="After" />',
      '      <BeforeAfter rows={gains} afterLabel="After" />',
      '      <Panel />',
      '    </Shell>',
      '  );',
      '}',
      '',
    ].join('\n'),
    'packages/pricing/package.json': { name: '@acme/pricing' },
    'packages/pricing/src/plans.ts': "export const plans = { starter: { tagline: 'Data that updates automatically.', promise: 'Numbers you can trust.' } };\n",
    // A shared panel with a heading of its own. Its package is not stamped, so the page names no element for it.
    'packages/ui/package.json': { name: '@acme/ui' },
    'packages/ui/src/Panel.tsx': 'export const Panel = () => <section><h2>Settings</h2></section>;\n',
  });
  linkPackage(repo, '@acme/pricing', 'packages/pricing');
  linkPackage(repo, '@acme/ui', 'packages/ui');

  const site = join(repo, 'apps/site');
  const hub = await startHub(site, { direct: true });
  const ask = talkTo(hub);
  const got = (file) => readFileSync(join(repo, file), 'utf8');
  const at = (file, opening, nth = 0) => stampOf(got(`apps/site/${file}`), file, opening, nth);
  /** What the page says of a row's text: the span that holds it, the row, the element that rendered the component, the layout. */
  const row = (nth) => ({
    parent: at('src/before-after.tsx', '<span>'),
    callers: [at('src/before-after.tsx', '<p '), at('src/home-page.tsx', '<BeforeAfter', nth), at('src/home-page.tsx', '<div>'), at('src/home-page.tsx', '<Shell')],
    tag: 'span',
  });
  return {
    hub,
    got,
    at,
    row,
    send: async (...edits) => {
      for (const one of edits) await ask('POST', '/api/edits', one);
      return ask('POST', '/api/send', { ids: edits.map((one) => one.id) });
    },
    now: async (id) => (await ask('GET', '/api/state')).edits.find((one) => one.id === id),
    observe: (id, shows) => ask('POST', '/api/observe', { id, shows }),
    again: (id) => ask('POST', '/api/send', { ids: [id] }),
  };
}

test('a text read from a list that a page handed the component is written there, though a shared package holds the same words', async () => {
  const app = await rowsApp();
  try {
    const plans = app.got('packages/pricing/src/plans.ts');
    // The span shows `row.after`; the row is one of `rows`; `rows` is what `<BeforeAfter rows={pains}>` gave;
    // `pains` is written out above it. The words were followed there, not searched for.
    const followed = edit('Data that updates automatically.', 'Reports that refresh themselves.', app.row(0), { id: 't1' });
    // The same component, handed a list built with a spread: what it holds is not all written out, so the package counts.
    const spread = edit('Numbers you can trust.', 'Figures you can rely on.', app.row(1), { id: 't2' });
    // The shared panel's own heading. The layout around it was handed a menu with the same word,
    // which says nothing about where the heading got it.
    const panel = edit('Settings', 'Preferences', { callers: [app.at('src/home-page.tsx', '<Panel'), app.at('src/home-page.tsx', '<div>'), app.at('src/home-page.tsx', '<Shell')], tag: 'h2' }, { id: 't3' });
    const answer = await app.send(followed, spread, panel);
    assert.deepEqual([answer.sent, answer.handed], [3, 2]);
    const home = app.got('apps/site/src/home-page.tsx');
    assert.ok(home.includes("after: 'Reports that refresh themselves.' },"));
    assert.ok(home.includes("after: 'Numbers you can trust.' }];"));
    assert.ok(home.includes("const menu = [{ label: 'Settings' }];"));
    assert.equal(app.got('packages/pricing/src/plans.ts'), plans);
    assert.deepEqual([(await app.now('t1')).status, (await app.now('t1')).direct], ['landed', true]);
    assert.deepEqual([(await app.now('t2')).status, (await app.now('t3')).status], ['sent', 'sent']);

    // The menu's own link goes to the agent as well. The layout it is read through renders what it wraps,
    // and what it wraps may hold another layout, made where no stamp shows it, such as in MDX.
    const link = edit('Settings', 'Preferences', { parent: app.at('src/home-page.tsx', '<a '), callers: [app.at('src/home-page.tsx', '<nav>'), app.at('src/home-page.tsx', '<div>'), app.at('src/home-page.tsx', '<Shell')], tag: 'a' }, { id: 't4' });
    assert.equal((await app.send(link)).handed, 1);
    assert.ok(app.got('apps/site/src/home-page.tsx').includes("const menu = [{ label: 'Settings' }];"));
  } finally {
    await app.hub.close();
  }
});

test('a text written where it was followed to is still proved by the page, and put back when the page does not show it', async () => {
  const app = await rowsApp();
  try {
    const before = app.got('apps/site/src/home-page.tsx');
    const change = edit('Data that updates automatically.', 'Reports that refresh themselves.', app.row(0), { id: 'p1' });
    assert.equal((await app.send(change)).handed, 0);
    assert.notEqual(app.got('apps/site/src/home-page.tsx'), before);

    // The page went on showing the old words: they came from somewhere else after all.
    await app.observe('p1', 'Data that updates automatically.');
    const failed = await app.now('p1');
    assert.equal(failed.status, 'mismatch');
    assert.match(failed.result, /written into the code, but the page did not change/);

    // Sent again, the file is put back first, and the change is for an agent.
    assert.equal((await app.again('p1')).handed, 1);
    assert.equal(app.got('apps/site/src/home-page.tsx'), before);
    const handed = await app.now('p1');
    assert.equal(handed.status, 'sent');
    assert.match(handed.previous, /wrote this into src\/home-page\.tsx, line 4 .* put back/);
  } finally {
    await app.hub.close();
  }
});

/** A hub of its own, writing directly, for a project of one page. */
async function onePage(page) {
  const project = writeFiles(folder('one-page'), { 'src/page.tsx': page });
  const own = await startHub(project, { direct: true });
  const ask = talkTo(own);
  const got = () => readFileSync(join(project, 'src/page.tsx'), 'utf8');
  return {
    hub: own,
    got,
    put: (code) => writeFileSync(join(project, 'src/page.tsx'), code),
    /** The stamp of the `nth` element that opens with `opening`, as the page has it now. */
    at: (opening, nth = 0) => stampOf(got(), 'src/page.tsx', opening, nth),
    save: (one) => ask('POST', '/api/edits', one),
    send: (...ids) => ask('POST', '/api/send', { ids }),
    revert: (id, newId) => ask('POST', '/api/revert', { id, newId }),
    now: async (id) => (await ask('GET', '/api/state')).edits.find((one) => one.id === id),
  };
}

test('texts sent together are written where the page saw them, though one of them shortens the file above another', async () => {
  const page = [
    "const PRIMARY = 'Keep';",
    "const SECONDARY = 'Keep';",
    'export function Page() {',
    '  return (',
    '    <main>',
    '      <p>',
    '        A paragraph that runs',
    '        over three lines',
    '        to the end.',
    '      </p>',
    '      <button>{PRIMARY}</button>',
    '      <hr />',
    '      <button>{SECONDARY}</button>',
    '    </main>',
    '  );',
    '}',
    '',
  ].join('\n');
  const app = await onePage(page);
  try {
    // The paragraph comes later in the file than the const the button shows, so it is written first,
    // and its three lines become one. The button's stamp was taken before that.
    const paragraph = edit('A paragraph that runs over three lines to the end.', 'Short now.', { parent: app.at('<p>'), callers: [app.at('<main>')], tag: 'p' });
    const button = edit('Keep', 'Store', { parent: app.at('<button>'), callers: [app.at('<main>')], tag: 'button' });
    await app.save(paragraph);
    await app.save(button);
    assert.equal((await app.send(paragraph.id, button.id)).handed, 0);
    assert.equal(app.got(), page.replace("PRIMARY = 'Keep'", "PRIMARY = 'Store'").replace(/<p>\n[^]*?<\/p>/, '<p>\n        Short now.\n      </p>'));
  } finally {
    await app.hub.close();
  }
});

test('a text followed through the code from a stamp the file has moved on from is left to the agent', async () => {
  const page = [
    "const NAV = [{ label: 'Company' }, { label: 'Blog' }];",
    "const END = [{ label: 'Company' }, { label: 'Jobs' }];",
    'export function Page() {',
    '  return (',
    '    <main>',
    '      <h1>Welcome</h1>',
    '      <nav>{NAV.map((link) => <a key={link.label}>{link.label}</a>)}</nav>',
    '      <div>{END.map((link) => <a key={link.label}>{link.label}</a>)}</div>',
    '    </main>',
    '  );',
    '}',
    '',
  ].join('\n');
  const app = await onePage(page);
  try {
    const target = { parent: app.at('<a '), callers: [app.at('<nav>'), app.at('<main>')], tag: 'a' };
    // Made on the page, and not sent yet.
    const company = edit('Company', 'About us', target, { id: 'moved' });
    await app.save(company);
    await new Promise((resolve) => setTimeout(resolve, 20));
    // Then the heading goes, and the links below move up to where the nav's stamp points.
    app.put(page.replace('      <h1>Welcome</h1>\n', ''));
    assert.equal((await app.send('moved')).handed, 1);
    assert.equal(app.got(), page.replace('      <h1>Welcome</h1>\n', ''));

    // Made again on the page as it is now, it is written into the nav.
    const again = edit('Company', 'About us', { parent: app.at('<a '), callers: [app.at('<nav>'), app.at('<main>')], tag: 'a' }, { id: 'fresh' });
    await app.save(again);
    assert.equal((await app.send('fresh')).handed, 0);
    assert.ok(app.got().startsWith("const NAV = [{ label: 'About us' }, { label: 'Blog' }];\nconst END = [{ label: 'Company' }"));
  } finally {
    await app.hub.close();
  }
});

test('a text in a prop of a component is written only from stamps that still name the code, and only where no element moves', async () => {
  const page = [
    "import { Notice, Tab } from 'ui-kit';",
    'export function Page() {',
    '  return (',
    '    <main>',
    '      <nav><Tab label="Home" /><Tab label="Billing" /></nav>',
    '      <Notice title="Saved" />',
    '      <Notice title="Saved" />',
    '    </main>',
    '  );',
    '}',
    '',
  ].join('\n');
  const app = await onePage(page);
  try {
    // An installed component shows its props in elements no file of the project writes: the page names it first.
    const of = (text, opening, nth, id) => edit(text, `${text} now`, { callers: [app.at(opening, nth), app.at('<main>')], tag: 'span' }, { id });
    // Longer words for the first tab would move the second along its line, and the edit keeps its stamps to be put back with.
    await app.save(of('Home', '<Tab ', 0, 'first'));
    assert.equal((await app.send('first')).handed, 1);
    assert.deepEqual((await app.now('first')).notWritten, { code: 'moves-elements' });
    // The last element of its line moves none.
    await app.save(of('Billing', '<Tab ', 1, 'last'));
    assert.equal((await app.send('last')).handed, 0);
    assert.ok(app.got().includes('<nav><Tab label="Home" /><Tab label="Billing now" /></nav>'));

    // Made on the second notice. Then a line comes in above, and the stamp it was made with names the first one.
    await app.save(of('Saved', '<Notice', 1, 'moved'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    const grown = app.got().replace('    <main>\n', '    <main>\n      <h1>Welcome</h1>\n');
    app.put(grown);
    assert.equal((await app.send('moved')).handed, 1);
    assert.deepEqual((await app.now('moved')).notWritten, { code: 'code-changed' });
    assert.equal(app.got(), grown);
    // Made again on the page as it is now, it is written into the second notice.
    await app.save(of('Saved', '<Notice', 1, 'fresh'));
    assert.equal((await app.send('fresh')).handed, 0);
    assert.ok(app.got().includes('<Notice title="Saved" />\n      <Notice title="Saved now" />'));
  } finally {
    await app.hub.close();
  }
});

test('a text in a prop of a shared package’s component is not written when the package holds the same words', async () => {
  const repo = writeFiles(folder('own-words'), {
    'package.json': { private: true, workspaces: ['apps/*', 'packages/*'] },
    'apps/site/package.json': { name: 'site', dependencies: { '@acme/ui': '*' } },
    'apps/site/src/page.tsx': 'import { Modal } from "@acme/ui";\nexport const Page = () => <main><Modal title="Close" /><Modal title="Archive" /></main>;\n',
    // The modal's own button says "Close" as well: a page that shows "Close" in the modal may show either.
    'packages/ui/package.json': { name: '@acme/ui' },
    'packages/ui/src/Modal.tsx': 'export const Modal = ({ title }) => <div><h2>{title}</h2><button>Close</button></div>;\n',
  });
  linkPackage(repo, '@acme/ui', 'packages/ui');
  const site = join(repo, 'apps/site');
  const other = await startHub(site, { direct: true });
  try {
    const talk = talkTo(other);
    const code = readFileSync(join(site, 'src/page.tsx'), 'utf8');
    const modal = (nth) => ({ callers: [stampOf(code, 'src/page.tsx', '<Modal', nth), stampOf(code, 'src/page.tsx', '<main>')], tag: 'button' });
    await talk('POST', '/api/edits', edit('Close', 'Dismiss', modal(0), { id: 'own' }));
    await talk('POST', '/api/edits', edit('Archive', 'Store away', { ...modal(1), tag: 'h2' }, { id: 'given' }));
    const answer = await talk('POST', '/api/send', {});
    assert.deepEqual([answer.sent, answer.handed], [2, 1]);
    const now = (await talk('GET', '/api/state')).edits;
    assert.deepEqual(now.find((one) => one.id === 'own').notWritten, { code: 'in-package' });
    assert.equal(readFileSync(join(site, 'src/page.tsx'), 'utf8'), code.replace('title="Archive"', 'title="Store away"'));
  } finally {
    await other.close();
  }
});

test('a text followed through the code is put back only where its stamps still name the same code', async () => {
  const page = (label) =>
    [
      `const NAV = [{ label: ${label} }];`,
      "const END = [{ label: 'About us' }];",
      'export function Page() {',
      '  return (',
      '    <main>',
      '      <p>',
      '        A paragraph that runs',
      '        over two lines.',
      '      </p>',
      '      <nav>{NAV.map((link) => <a key={link.label}>{link.label}</a>)}</nav>',
      '      <nav>{END.map((link) => <a key={link.label}>{link.label}</a>)}</nav>',
      '    </main>',
      '  );',
      '}',
      '',
    ].join('\n');
  const nav = (app) => ({ parent: app.at('<a '), callers: [app.at('<nav>'), app.at('<main>')], tag: 'a' });

  // Written on one line instead of two, the words would move both lists up a line. The edit keeps
  // the page's stamps to put the words back with, and the first one would then name the second list.
  const twoLines = await onePage(page('`Company\n  info`'));
  try {
    const company = edit('Company info', 'About us', nav(twoLines));
    await twoLines.save(company);
    assert.equal((await twoLines.send(company.id)).handed, 1);
    assert.equal(twoLines.got(), page('`Company\n  info`'));
  } finally {
    await twoLines.hub.close();
  }

  // Longer words before an element on the same line move it along that line.
  const oneLine = "const SAVE = 'Save'; export const Page = () => <main><button>{SAVE}</button></main>;\n";
  const sameLine = await onePage(oneLine);
  try {
    const save = edit('Save', 'Store it', { parent: sameLine.at('<button>'), callers: [sameLine.at('<main>')], tag: 'button' });
    await sameLine.save(save);
    assert.equal((await sameLine.send(save.id)).handed, 1);
    assert.equal(sameLine.got(), oneLine);
  } finally {
    await sameLine.hub.close();
  }

  // Below every element, the words may take fewer lines: nothing the page names moves.
  const below = (intro) => ['export function Page() {', '  return <main><p>{INTRO}</p></main>;', '}', `const INTRO = ${intro};`, ''].join('\n');
  const atEnd = await onePage(below('`Hello\n  there`'));
  try {
    const hello = edit('Hello there', 'Hi there', { parent: atEnd.at('<p>'), callers: [atEnd.at('<main>')], tag: 'p' });
    await atEnd.save(hello);
    assert.equal((await atEnd.send(hello.id)).handed, 0);
    assert.equal(atEnd.got(), below('`Hi there`'));
  } finally {
    await atEnd.hub.close();
  }

  const app = await onePage(page("'Company info'"));
  try {
    // Written, and put back: the stamps still name the first list.
    const company = edit('Company info', 'About us', nav(app), { id: 'first' });
    await app.save(company);
    assert.equal((await app.send('first')).handed, 0);
    assert.equal(app.got(), page("'About us'"));
    assert.equal((await app.revert('first', 'back')).status, 'landed');
    assert.equal(app.got(), page("'Company info'"));

    // Written again, then the paragraph above becomes one line: the stamps the edit was made with
    // now name the second list, which holds the same words. Put back, it goes to the agent.
    const again = edit('Company info', 'About us', nav(app), { id: 'second' });
    await app.save(again);
    assert.equal((await app.send('second')).handed, 0);
    await new Promise((resolve) => setTimeout(resolve, 20));
    app.put(app.got().replace('A paragraph that runs\n        over two lines.', 'A paragraph on one line.'));
    const shifted = app.got();
    assert.equal((await app.revert('second', 'back again')).status, 'sent');
    assert.equal(app.got(), shifted);
  } finally {
    await app.hub.close();
  }
});

test('other wordings are kept until they are picked from or turned down, across a restart of the hub', async () => {
  const kept = folder('wordings');
  const ask = { id: 'v1', page: '/', target: { callers: [], tag: 'h1' }, text: 'Old heading', count: 3, instruction: 'shorter', surroundings: '' };
  let one = await startHub(kept);
  // The hub that runs now: the first, then the one started after it.
  const talk = (...asked) => talkTo(one)(...asked);
  try {
    await talk('POST', '/api/variations', ask);
    await talk('POST', '/api/variations', { ...ask, id: 'v2', text: 'Second heading' });
    // An agent takes both and answers the first.
    await talk('GET', '/agent/work?agent=a1');
    await talk('POST', '/agent/variations?agent=a1', { id: 'v1', options: ['Heading', 'Title', 'Top'] });
  } finally {
    await one.close();
  }

  one = await startHub(kept);
  try {
    const { variations } = await talk('GET', '/api/state');
    const first = variations.find((request) => request.id === 'v1');
    assert.deepEqual([first.status, first.options, first.instruction], ['done', ['Heading', 'Title', 'Top'], 'shorter']);
    // The one that was being written when the hub stopped is asked for again.
    assert.equal(variations.find((request) => request.id === 'v2').status, 'waiting');

    await talk('DELETE', '/api/variations/v1');
    assert.deepEqual((await talk('GET', '/api/state')).variations.map((request) => request.id), ['v2']);
  } finally {
    await one.close();
  }
});

test('a project can keep the hub from writing, and pick the agent’s model and effort', () => {
  const saved = { ...process.env };
  for (const name of Object.keys(saved)) if (name.startsWith('LASTWORD_')) delete process.env[name];
  try {
    assert.deepEqual(hubArguments(), []);
    assert.deepEqual(hubArguments({ direct: false }), ['--direct', 'off']);
    assert.deepEqual(hubArguments({ agent: { model: 'fable', effort: 'high' } }), ['--model', 'fable', '--effort', 'high']);
    process.env.LASTWORD_DIRECT = 'off';
    process.env.LASTWORD_EFFORT = 'low';
    assert.deepEqual(hubArguments(), ['--effort', 'low', '--direct', 'off']);
    // The environment is for one run, so it wins over what the config says.
    Object.assign(process.env, { LASTWORD_MODEL: 'haiku', LASTWORD_CLAUDE: '/one/claude', LASTWORD_EDITOR: 'zed' });
    assert.deepEqual(
      hubArguments({ agent: { model: 'fable', effort: 'high', command: '/other/claude' }, direct: true, editor: 'code' }),
      ['--model', 'haiku', '--effort', 'low', '--direct', 'off', '--claude', '/one/claude', '--editor', 'zed'],
    );
  } finally {
    process.env = saved;
  }
});
