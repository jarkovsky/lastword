import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { startHub } from '../dist/hub/server.js';
import { CHANNEL_INSTRUCTIONS, CHANNEL_MESSAGE, INSTRUCTIONS } from '../dist/mcp/guide.js';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
let hub;
let root;
let app;
let client;

const page = async (method, path, body) => {
  const response = await fetch(`http://127.0.0.1:${hub.port}${path}`, {
    method,
    headers: { 'x-better-editor-token': hub.token, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return response.json();
};

const edit = (id, before, after, extra = {}) => ({
  id,
  kind: 'text',
  page: '/',
  target: { parent: 'src/App.tsx:2:10', callers: ['src/main.tsx:5:3'], tag: 'h1', context: 'Pricing' },
  before,
  after,
  reach: 0,
  status: 'pending',
  createdAt: 0,
  updatedAt: 0,
  ...extra,
});

const textOf = (result) => result.content.map((part) => part.text).join('\n');
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function connect(...more) {
  const next = new Client({ name: 'test-agent', version: '0.0.0' });
  await next.connect(new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp', '--root', root, ...more], stderr: 'inherit' }));
  return next;
}

before(async () => {
  // A monorepo: the agent works at the top, the dev server runs in apps/web.
  root = realpathSync(mkdtempSync(join(tmpdir(), 'be-mcp-')));
  app = join(root, 'apps', 'web');
  mkdirSync(join(app, 'src'), { recursive: true });
  writeFileSync(join(app, 'package.json'), '{"name":"web"}');
  writeFileSync(join(app, 'src/App.tsx'), 'export function App() {\n  return <h1>Old words</h1>;\n}\n');
  mkdirSync(join(app, 'content'));
  writeFileSync(join(app, 'content/news.mdx'), '## News\n\n- Recurring invoices that send themselves\n- Reminders for late payers\n');
  hub = await startHub(app);
  writeFileSync(join(app, '.better-editor/hub.json'), JSON.stringify({ port: hub.port, token: hub.token, pid: process.pid, root: app }));
  client = await connect();
});

after(async () => {
  await client?.close();
  await hub.close();
});

test('what the agent is told fits where Claude Code cuts it', async () => {
  assert.equal(client.getInstructions(), INSTRUCTIONS);
  assert.ok(INSTRUCTIONS.length < 2048, `instructions are ${INSTRUCTIONS.length} characters`);
  const withChannel = `${INSTRUCTIONS}\n\n${CHANNEL_INSTRUCTIONS}`;
  assert.ok(withChannel.length < 2048, `instructions with a channel are ${withChannel.length} characters`);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((tool) => tool.name), ['wait_for_edits', 'report_edits', 'submit_variations']);
  for (const tool of tools) assert.ok(tool.description.length < 2048, `${tool.name} is ${tool.description.length} characters`);
});

test('the hub shows the agent as connected while its app is open', async () => {
  for (let i = 0; i < 40 && !(await page('GET', '/api/state')).agent.connected; i++) await pause(100);
  assert.equal((await page('GET', '/api/state')).agent.connected, true);
});

test('an edit reaches the agent with its place in the code, and the report confirms it', async () => {
  const resolution = (await page('POST', '/api/resolve', { items: [{ text: 'Old words', parent: 'src/App.tsx:2:10' }] })).items[0];
  await page('POST', '/api/edits', edit('m1', 'Old words', 'New words', { resolution }));
  await page('POST', '/api/send', {});

  const result = await client.callTool({ name: 'wait_for_edits', arguments: { timeout_seconds: 5 } });
  const message = textOf(result);
  const data = JSON.parse(message.slice(message.indexOf('{')));
  assert.match(message, /^1 edit from Better Editor/);
  assert.deepEqual(data.edits[0], {
    id: 'm1',
    kind: 'text',
    page: '/',
    from: 'Old words',
    to: 'New words',
    // Paths are given from the folder the agent works in, not from the dev server's.
    source: 'apps/web/src/App.tsx:2:14',
    sourceFoundBy: 'element',
    element: { tag: 'h1', at: 'apps/web/src/App.tsx:2:10', inside: ['apps/web/src/main.tsx:5:3'], near: 'Pricing' },
  });

  writeFileSync(join(app, 'src/App.tsx'), 'export function App() {\n  return <h1>New words</h1>;\n}\n');
  const report = await client.callTool({ name: 'report_edits', arguments: { results: [{ id: 'm1', status: 'applied' }] } });
  assert.match(textOf(report), /m1: landed/);
  assert.equal((await page('GET', '/api/state')).edits[0].status, 'landed');
});

test('a block from a Markdown file reaches the agent with the place of its first words', async () => {
  const block = edit('md1', 'Recurring invoices that send themselves', 'Recurring invoices that send themselves', {
    kind: 'block',
    target: { callers: ['src/App.tsx:2:10'], tag: 'li', context: 'News' },
    beforeHtml: '<li>Recurring invoices that send themselves</li>',
    afterHtml: '<li><strong>Recurring invoices</strong> that send themselves</li>',
  });
  await page('POST', '/api/edits', block);
  await page('POST', '/api/send', {});
  const text = textOf(await client.callTool({ name: 'wait_for_edits', arguments: { timeout_seconds: 5 } }));
  const sent = JSON.parse(text.slice(text.indexOf('{'))).edits.find((item) => item.id === 'md1');
  assert.equal(sent.kind, 'block');
  assert.equal(sent.source, undefined);
  assert.deepEqual(sent.element, {
    tag: 'li',
    firstWordsAt: 'apps/web/content/news.mdx:3:3',
    inside: ['apps/web/src/App.tsx:2:10'],
    near: 'News',
  });
  await client.callTool({ name: 'report_edits', arguments: { results: [{ id: 'md1', status: 'failed', note: 'Only a test.' }] } });
  await page('DELETE', '/api/edits/md1');
});

test('a waiting agent shows as listening and gets a send at once', async () => {
  const waiting = client.callTool({ name: 'wait_for_edits', arguments: { timeout_seconds: 20 } });
  for (let i = 0; i < 40 && !(await page('GET', '/api/state')).agent.waiting; i++) await pause(50);
  assert.equal((await page('GET', '/api/state')).agent.waiting, true);

  await page('POST', '/api/edits', edit('m2', 'New words', 'Newer words'));
  const started = Date.now();
  await page('POST', '/api/send', { ids: ['m2'] });
  const message = textOf(await waiting);
  assert.ok(Date.now() - started < 1500, `took ${Date.now() - started} ms`);
  assert.match(message, /"to": "Newer words"/);
  assert.equal((await page('GET', '/api/state')).agent.waiting, false);

  const report = await client.callTool({
    name: 'report_edits',
    arguments: { results: [{ id: 'm2', status: 'failed', note: 'That heading comes from the CMS.' }] },
  });
  assert.match(textOf(report), /m2: recorded as failed/);
  const failed = (await page('GET', '/api/state')).edits.find((item) => item.id === 'm2');
  assert.equal(failed.result, 'That heading comes from the CMS.');

  // Sent again, the agent is told what went wrong the first time.
  await page('POST', '/api/send', { ids: ['m2'] });
  const again = textOf(await client.callTool({ name: 'wait_for_edits', arguments: { timeout_seconds: 5 } }));
  assert.match(again, /"lastAttempt": "That heading comes from the CMS\."/);
  assert.doesNotMatch(again, /handedBefore/);
});

test('an edit the agent took and never reported comes back when it asks again', async () => {
  // "m2" was handed out and not reported: the person turned the change down in the terminal, say.
  assert.equal((await page('GET', '/api/state')).edits.find((item) => item.id === 'm2').status, 'working');
  const message = textOf(await client.callTool({ name: 'wait_for_edits', arguments: { timeout_seconds: 5 } }));
  assert.match(message, /^1 edit from Better Editor/);
  assert.match(message, /"id": "m2"/);
  assert.match(message, /"handedBefore": true/);
  assert.match(message, /given to you earlier and never reported/);

  const report = await client.callTool({
    name: 'report_edits',
    arguments: { results: [{ id: 'm2', status: 'failed', note: 'The person turned the change down.' }] },
  });
  assert.match(textOf(report), /m2: recorded as failed/);
});

test('with nothing to do, the wait ends empty and says to call again', async () => {
  const message = textOf(await client.callTool({ name: 'wait_for_edits', arguments: { timeout_seconds: 1 } }));
  assert.match(message, /Nothing was sent in the last 1 seconds\. Call wait_for_edits again/);
});

test('an agent that only came for what was waiting is not told to keep watching', async () => {
  await page('POST', '/api/edits', edit('m5', 'Missing words', 'Other words'));
  await page('POST', '/api/send', { ids: ['m5'] });
  const work = textOf(await client.callTool({ name: 'wait_for_edits', arguments: { timeout_seconds: 0 } }));
  assert.match(work, /"id": "m5"/);
  assert.match(work, /When these are done, call wait_for_edits with timeout_seconds 0 once more, in case more came in\./);
  assert.doesNotMatch(work, /keep watching/);

  const report = textOf(
    await client.callTool({ name: 'report_edits', arguments: { results: [{ id: 'm5', status: 'failed', note: 'Those words are not in the code.' }] } }),
  );
  assert.match(report, /Call wait_for_edits with timeout_seconds 0 once more, in case more came in\./);
  assert.doesNotMatch(report, /keep watching/);

  // Nothing is left: the agent stops here.
  assert.equal(textOf(await client.callTool({ name: 'wait_for_edits', arguments: { timeout_seconds: 0 } })), 'Nothing is waiting.');
  // Asked to wait, it is a watching agent again.
  const watching = textOf(await client.callTool({ name: 'wait_for_edits', arguments: { timeout_seconds: 1 } }));
  assert.match(watching, /Call wait_for_edits again to keep watching\./);
});

test('variations are asked of the agent and shown to the person', async () => {
  await page('POST', '/api/variations', {
    id: 'v1',
    page: '/',
    target: { parent: 'src/App.tsx:2:10', callers: [], tag: 'h1' },
    text: 'New words',
    count: 2,
    instruction: 'shorter',
    surroundings: 'Pricing New words',
    status: 'waiting',
    options: [],
    createdAt: 0,
  });
  const message = textOf(await client.callTool({ name: 'wait_for_edits', arguments: { timeout_seconds: 5 } }));
  assert.match(message, /^1 request for variations from Better Editor/);
  assert.match(message, /"instruction": "shorter"/);
  await client.callTool({ name: 'submit_variations', arguments: { id: 'v1', options: ['New', 'Words'] } });
  const state = await page('GET', '/api/state');
  assert.deepEqual(state.variations[0].options, ['New', 'Words']);
});

test('an edit taken back by the person is not marked by a late report', async () => {
  await page('POST', '/api/edits', edit('m3', 'A', 'B'));
  await page('POST', '/api/send', { ids: ['m3'] });
  await client.callTool({ name: 'wait_for_edits', arguments: { timeout_seconds: 5 } });
  await page('POST', '/api/recall', { id: 'm3' });
  const report = textOf(await client.callTool({ name: 'report_edits', arguments: { results: [{ id: 'm3', status: 'applied' }] } }));
  assert.match(report, /m3: the person took this edit back/);
  assert.equal((await page('GET', '/api/state')).edits.find((item) => item.id === 'm3').status, 'pending');
});

test('when the agent leaves with edits in hand, they are offered again', async () => {
  await page('POST', '/api/send', { ids: ['m3'] });
  await client.callTool({ name: 'wait_for_edits', arguments: { timeout_seconds: 5 } });
  assert.equal((await page('GET', '/api/state')).edits.find((item) => item.id === 'm3').status, 'working');
  await client.close();
  client = null;
  let state;
  for (let i = 0; i < 50; i++) {
    state = await page('GET', '/api/state');
    if (!state.agent.connected) break;
    await pause(100);
  }
  assert.equal(state.agent.connected, false);
  assert.equal(state.edits.find((item) => item.id === 'm3').status, 'sent');

  // The next session picks them up.
  client = await connect();
  const message = textOf(await client.callTool({ name: 'wait_for_edits', arguments: { timeout_seconds: 5 } }));
  assert.match(message, /"id": "m3"/);
});

test('with a channel, an agent that is not watching is told once when edits are sent', async () => {
  const messages = [];
  const idle = await connect('--channel');
  try {
    idle.fallbackNotificationHandler = async (notification) => void messages.push(notification);
    assert.equal(idle.getInstructions(), `${INSTRUCTIONS}\n\n${CHANNEL_INSTRUCTIONS}`);
    // The bridge needs a moment to find the dev server, and longer on a busy machine.
    for (let i = 0; i < 100 && !hub.store.externalTakes(); i++) await pause(100);
    // An agent that a send wakes is one the dev server leaves the edits to.
    assert.equal(hub.store.externalTakes(), true);

    await page('POST', '/api/edits', edit('m6', 'Missing words', 'Other words'));
    await page('POST', '/api/send', { ids: ['m6'] });
    for (let i = 0; i < 50 && !messages.length; i++) await pause(100);
    assert.equal(messages.length, 1);
    assert.equal(messages[0].method, 'notifications/claude/channel');
    assert.deepEqual(messages[0].params, { content: CHANNEL_MESSAGE, meta: { kind: 'edits' } });
    // The message is ours alone: it never carries what the person typed.
    assert.doesNotMatch(messages[0].params.content, /Other words/);

    const work = textOf(await idle.callTool({ name: 'wait_for_edits', arguments: { timeout_seconds: 0 } }));
    assert.match(work, /"id": "m6"/);
    await idle.callTool({ name: 'report_edits', arguments: { results: [{ id: 'm6', status: 'failed', note: 'Those words are not in the code.' }] } });
    await pause(500);
    assert.equal(messages.length, 1);
  } finally {
    await idle.close();
  }
});

test('a note reaches the agent with the words it is about, and a message about the page with no element', async () => {
  const note = (id, extra) => ({ ...edit(id, 'Old words', ''), kind: 'note', note: 'Make this friendlier', ...extra });
  await page('POST', '/api/edits', note('m7', { quote: 'Old' }));
  await page('POST', '/api/edits', note('m8', { before: '', target: { callers: [], tag: 'page' } }));
  await page('POST', '/api/send', { ids: ['m7', 'm8'] });
  const work = JSON.parse(textOf(await client.callTool({ name: 'wait_for_edits', arguments: { timeout_seconds: 5 } })).match(/\{[\s\S]*\}/)[0]);
  const [pinned, message] = ['m7', 'm8'].map((id) => work.edits.find((item) => item.id === id));
  assert.equal(pinned.quote, 'Old');
  assert.equal(pinned.text, 'Old words');
  assert.equal(pinned.element.at, 'apps/web/src/App.tsx:2:10');
  assert.equal(message.about, 'the whole page');
  assert.equal(message.element, undefined);

  await client.callTool({
    name: 'report_edits',
    arguments: { results: [{ id: 'm7', status: 'applied', note: 'Reworded it.' }, { id: 'm8', status: 'applied', note: 'Done across the page.' }] },
  });
  const state = await page('GET', '/api/state');
  // The pinned note stays with its element; the message lives on in the conversation.
  assert.equal(state.edits.find((item) => item.id === 'm7').status, 'landed');
  assert.equal(state.edits.find((item) => item.id === 'm8'), undefined);
  assert.deepEqual(state.activity.map((line) => `${line.kind}: ${line.text}`).slice(-2), ['person: Make this friendlier', 'say: Done across the page.']);
});
