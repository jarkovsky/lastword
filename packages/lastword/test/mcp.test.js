import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
// The bridge speaks MCP itself (`src/mcp/stdio.ts`). The published SDK plays the agent's app here,
// so that what the bridge says is what a real client understands.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ErrorCode, ListResourcesResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { projectId } from '../dist/hub/id.js';
import { startHub } from '../dist/hub/server.js';
import { FILM, clipOf, writeFiles } from './support.js';
import { CHANNEL_INSTRUCTIONS, CHANNEL_MESSAGE, DATA_NOTICE, INSTRUCTIONS } from '../dist/agent/guide.js';
import { describeSelfWrites } from '../dist/agent/describe.js';
import { stepsFor } from '../dist/agent/steps.js';
import { Hubs } from '../dist/mcp/hubs.js';
import { workMessage } from '../dist/mcp/messages.js';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
let hub;
let root;
let app;
let client;

const page = async (method, path, body) => {
  const response = await fetch(`http://127.0.0.1:${hub.port}${path}`, {
    method,
    headers: { 'x-lastword-token': hub.token, 'content-type': 'application/json' },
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
const hubState = () => page('GET', '/api/state');
/** Looks again every `ms`, at most `tries` times, until `check` holds. The test asserts what it needs afterwards. */
const soon = async (check, tries, ms) => {
  for (let i = 0; i < tries && !(await check()); i++) await pause(ms);
};
/** Asks for work as the agent does, waiting up to `seconds` for some, and gives what it was told. */
const waitForEdits = async (seconds, agent = client) => textOf(await agent.callTool({ name: 'wait_for_edits', arguments: { timeout_seconds: seconds } }));
/** Reports what became of edits as the agent does, and gives what it was told. */
const reportEdits = async (results, agent = client) => textOf(await agent.callTool({ name: 'report_edits', arguments: { results } }));

async function connect(...more) {
  const next = new Client({ name: 'test-agent', version: '0.0.0' });
  await next.connect(new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp', '--root', root, ...more], stderr: 'inherit' }));
  return next;
}

before(async () => {
  // A monorepo: the agent works at the top, the dev server runs in apps/web.
  root = realpathSync(mkdtempSync(join(tmpdir(), 'lw-mcp-')));
  app = join(root, 'apps', 'web');
  mkdirSync(join(app, 'src'), { recursive: true });
  writeFileSync(join(app, 'package.json'), '{"name":"web"}');
  writeFileSync(join(app, 'src/App.tsx'), 'export function App() {\n  return <h1>Old words</h1>;\n}\n');
  mkdirSync(join(app, 'content'));
  writeFileSync(join(app, 'content/news.mdx'), '## News\n\n- Recurring invoices that send themselves\n- Reminders for late payers\n');
  hub = await startHub(app);
  writeFileSync(join(app, '.lastword/hub.json'), JSON.stringify({ port: hub.port, token: hub.token, pid: process.pid, root: app }));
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
  await soon(async () => (await hubState()).agent.connected, 40, 100);
  assert.equal((await hubState()).agent.connected, true);
});

test('an edit reaches the agent with its place in the code, and the report confirms it', async () => {
  const resolution = (await page('POST', '/api/resolve', { items: [{ text: 'Old words', parent: 'src/App.tsx:2:10' }] })).items[0];
  await page('POST', '/api/edits', edit('m1', 'Old words', 'New words', { resolution }));
  await page('POST', '/api/send', {});

  const message = await waitForEdits(5);
  const data = JSON.parse(message.slice(message.indexOf('{')));
  assert.match(message, /^1 edit from Last Word/);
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
  assert.match(await reportEdits([{ id: 'm1', status: 'applied' }]), /m1: landed/);
  assert.equal((await hubState()).edits[0].status, 'landed');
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
  const text = await waitForEdits(5);
  const sent = JSON.parse(text.slice(text.indexOf('{'))).edits.find((item) => item.id === 'md1');
  assert.equal(sent.kind, 'block');
  assert.equal(sent.source, undefined);
  assert.deepEqual(sent.element, {
    tag: 'li',
    firstWordsAt: 'apps/web/content/news.mdx:3:3',
    inside: ['apps/web/src/App.tsx:2:10'],
    near: 'News',
  });
  await reportEdits([{ id: 'md1', status: 'failed', note: 'Only a test.' }]);
  await page('DELETE', '/api/edits/md1');
});

test('a waiting agent shows as listening and gets a send at once', async () => {
  const waiting = waitForEdits(20);
  await soon(async () => (await hubState()).agent.waiting, 40, 50);
  assert.equal((await hubState()).agent.waiting, true);

  await page('POST', '/api/edits', edit('m2', 'New words', 'Newer words'));
  const started = Date.now();
  await page('POST', '/api/send', { ids: ['m2'] });
  const message = await waiting;
  assert.ok(Date.now() - started < 1500, `took ${Date.now() - started} ms`);
  assert.match(message, /"to": "Newer words"/);
  assert.equal((await hubState()).agent.waiting, false);

  assert.match(await reportEdits([{ id: 'm2', status: 'failed', note: 'That heading comes from the CMS.' }]), /m2: recorded as failed/);
  const failed = (await hubState()).edits.find((item) => item.id === 'm2');
  assert.equal(failed.result, 'That heading comes from the CMS.');

  // Sent again, the agent is told what went wrong the first time.
  await page('POST', '/api/send', { ids: ['m2'] });
  const again = await waitForEdits(5);
  assert.match(again, /"lastAttempt": "That heading comes from the CMS\."/);
  assert.doesNotMatch(again, /handedBefore/);
});

test('an edit the agent took and never reported comes back when it asks again', async () => {
  // "m2" was handed out and not reported: the person turned the change down in the terminal, say.
  assert.equal((await hubState()).edits.find((item) => item.id === 'm2').status, 'working');
  const message = await waitForEdits(5);
  assert.match(message, /^1 edit from Last Word/);
  assert.match(message, /"id": "m2"/);
  assert.match(message, /"handedBefore": true/);
  assert.match(message, /given to you earlier and never reported/);

  assert.match(await reportEdits([{ id: 'm2', status: 'failed', note: 'The person turned the change down.' }]), /m2: recorded as failed/);
});

test('with nothing to do, the wait ends empty and says to call again', async () => {
  const message = await waitForEdits(1);
  assert.match(message, /Nothing was sent in the last 1 seconds\. Call wait_for_edits again/);
});

test('an agent that only came for what was waiting is not told to keep watching', async () => {
  await page('POST', '/api/edits', edit('m5', 'Missing words', 'Other words'));
  await page('POST', '/api/send', { ids: ['m5'] });
  const work = await waitForEdits(0);
  assert.match(work, /"id": "m5"/);
  assert.match(work, /When these are done, call wait_for_edits with timeout_seconds 0 once more, in case more came in\./);
  assert.doesNotMatch(work, /keep watching/);

  const report = await reportEdits([{ id: 'm5', status: 'failed', note: 'Those words are not in the code.' }]);
  assert.match(report, /Call wait_for_edits with timeout_seconds 0 once more, in case more came in\./);
  assert.doesNotMatch(report, /keep watching/);

  // Nothing is left: the agent stops here.
  assert.equal(await waitForEdits(0), 'Nothing is waiting.');
  // Asked to wait, it is a watching agent again.
  const watching = await waitForEdits(1);
  assert.match(watching, /Call wait_for_edits again to keep watching\./);
});

test('what the dev server changed in the code itself since the last turn is handed to an agent of the person\'s own as data, file by file, from the folder it works in', () => {
  const changed = describeSelfWrites(
    [{ file: 'src/Card.tsx', did: 'took version 2 of a note out again, after the person tried it', note: 'Show the cards in another way' }],
    root,
    app,
  );
  const told = (lastWordChanged) =>
    workMessage({ lastWordChanged, edits: [{ id: 'n1' }], variations: [], steps: stepsFor([], { changed: lastWordChanged.length > 0 }), more: 0 });
  const message = told(changed);
  const data = JSON.parse(message.slice(message.indexOf('{')));
  assert.deepEqual(data.lastWordChanged, [{ file: 'apps/web/src/Card.tsx', lastWord: 'took version 2 of a note out again, after the person tried it', note: 'Show the cards in another way' }]);
  // What it means is said with the work, above the data; without any, nothing is said of it.
  assert.ok(message.indexOf('"lastWordChanged" lists the files') < message.indexOf(DATA_NOTICE));
  assert.doesNotMatch(told([]), /lastWordChanged/);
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
  const message = await waitForEdits(5);
  assert.match(message, /^1 request for variations from Last Word/);
  assert.match(message, /"instruction": "shorter"/);
  await client.callTool({ name: 'submit_variations', arguments: { id: 'v1', options: ['New', 'Words'] } });
  const state = await hubState();
  assert.deepEqual(state.variations[0].options, ['New', 'Words']);
});

test('an edit taken back by the person is not marked by a late report', async () => {
  await page('POST', '/api/edits', edit('m3', 'A', 'B'));
  await page('POST', '/api/send', { ids: ['m3'] });
  await waitForEdits(5);
  await page('POST', '/api/recall', { id: 'm3' });
  const report = await reportEdits([{ id: 'm3', status: 'applied' }]);
  assert.match(report, /m3: the person took this edit back/);
  assert.equal((await hubState()).edits.find((item) => item.id === 'm3').status, 'pending');
});

test('when the agent leaves with edits in hand, they are offered again', async () => {
  await page('POST', '/api/send', { ids: ['m3'] });
  await waitForEdits(5);
  assert.equal((await hubState()).edits.find((item) => item.id === 'm3').status, 'working');
  await client.close();
  client = null;
  let state;
  for (let i = 0; i < 50; i++) {
    state = await hubState();
    if (!state.agent.connected) break;
    await pause(100);
  }
  assert.equal(state.agent.connected, false);
  assert.equal(state.edits.find((item) => item.id === 'm3').status, 'sent');

  // The next session picks them up.
  client = await connect();
  const message = await waitForEdits(5);
  assert.match(message, /"id": "m3"/);
});

test('with a channel, an agent that is not watching is told once when edits are sent', async () => {
  const messages = [];
  const idle = await connect('--channel');
  try {
    idle.fallbackNotificationHandler = async (notification) => void messages.push(notification);
    assert.equal(idle.getInstructions(), `${INSTRUCTIONS}\n\n${CHANNEL_INSTRUCTIONS}`);
    // The bridge needs a moment to find the dev server, and longer on a busy machine.
    await soon(() => hub.store.externalTakes(), 100, 100);
    // An agent that a send wakes is one the dev server leaves the edits to.
    assert.equal(hub.store.externalTakes(), true);

    await page('POST', '/api/edits', edit('m6', 'Missing words', 'Other words'));
    await page('POST', '/api/send', { ids: ['m6'] });
    await soon(() => messages.length, 50, 100);
    assert.equal(messages.length, 1);
    assert.equal(messages[0].method, 'notifications/claude/channel');
    assert.deepEqual(messages[0].params, { content: CHANNEL_MESSAGE, meta: { kind: 'edits' } });
    // The message is ours alone: it never carries what the person typed.
    assert.doesNotMatch(messages[0].params.content, /Other words/);

    const work = await waitForEdits(0, idle);
    assert.match(work, /"id": "m6"/);
    await reportEdits([{ id: 'm6', status: 'failed', note: 'Those words are not in the code.' }], idle);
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
  const work = JSON.parse((await waitForEdits(5)).match(/\{[\s\S]*\}/)[0]);
  const [pinned, message] = ['m7', 'm8'].map((id) => work.edits.find((item) => item.id === id));
  assert.equal(pinned.quote, 'Old');
  assert.equal(pinned.text, 'Old words');
  assert.equal(pinned.element.at, 'apps/web/src/App.tsx:2:10');
  assert.equal(message.about, 'the whole page');
  assert.equal(message.element, undefined);

  await reportEdits([
    { id: 'm7', status: 'applied', note: 'Reworded it.' },
    { id: 'm8', status: 'applied', note: 'Done across the page.' },
  ]);
  const state = await hubState();
  // The pinned note stays with its element; the message lives on in the conversation.
  assert.equal(state.edits.find((item) => item.id === 'm7').status, 'landed');
  assert.equal(state.edits.find((item) => item.id === 'm8'), undefined);
  assert.deepEqual(state.activity.map((line) => `${line.kind}: ${line.text}`).slice(-2), ['person: Make this friendlier', 'say: Done across the page.']);
});

test('an answer to a note reaches the agent with what was said before, and a note that is turned down asks for the code as it was', async () => {
  const take = async () => {
    const message = await waitForEdits(5);
    return { message, note: JSON.parse(message.match(/\{[\s\S]*\}/)[0]).edits.find((item) => item.id === 'm7') };
  };
  // The person answers what the agent made of the note in the test above.
  assert.equal((await page('POST', '/api/follow', { id: 'm7', note: 'Shorter still', shows: 'Hello there' })).status, 'sent');
  let got = await take();
  assert.equal(got.note.note, 'Shorter still');
  assert.equal(got.note.text, 'Hello there');
  assert.deepEqual(got.note.earlier, [{ person: 'Make this friendlier' }, { you: 'Reworded it.' }]);
  // The hub saw none of this agent's changes: it has none to hand back, and says that there were some.
  assert.equal(got.note.made, undefined);
  assert.equal(got.note.madeIsIncomplete, true);
  assert.match(got.message, /A note with "earlier" goes on from what was said about it before/);
  assert.doesNotMatch(got.message, /A note with "undo"/);
  // What was said is copy to read, like the note itself: it comes after the line that says so.
  assert.ok(got.message.indexOf('A note with "earlier"') < got.message.indexOf('"earlier": ['));
  await reportEdits([{ id: 'm7', status: 'applied', note: 'Cut it to two words.' }]);
  let kept = (await hubState()).edits.find((item) => item.id === 'm7');
  assert.deepEqual([kept.status, kept.confirmedBy, kept.result], ['landed', 'agent', 'Cut it to two words.']);

  assert.equal((await page('POST', '/api/reject', { id: 'm7' })).undo, true);
  got = await take();
  assert.equal(got.note.undo, true);
  assert.equal('note' in got.note, false);
  assert.deepEqual(got.note.earlier.slice(-2), [{ person: 'Shorter still' }, { you: 'Cut it to two words.' }]);
  assert.match(got.message, /A note with "undo" was turned down by the person: put the code back as it was before anything was changed for that note/);
  assert.match(got.message, /With "madeIsIncomplete", or without "made", more was changed for the note than is listed: go by what you changed for it yourself/);
  await reportEdits([{ id: 'm7', status: 'applied', note: 'It reads as before.' }]);
  kept = (await hubState()).edits.find((item) => item.id === 'm7');
  assert.deepEqual([kept.status, kept.undo, kept.result], ['landed', true, 'It reads as before.']);
  // What was asked and answered before; the turning down itself is what stands now.
  assert.equal(kept.thread.length, 4);
});

test("a clip reaches the person's own agent as pictures it can open from where it works, earlier ones with what was asked then", async () => {
  const note = { ...edit('m9', 'Old words', ''), kind: 'note', note: 'The heading jumps when the page loads' };
  await page('POST', '/api/edits', note);
  const recorded = (await page('PUT', '/api/edits/m9/clip', { ...clipOf(2), film: FILM })).clip;
  assert.ok(recorded.film);
  await page('POST', '/api/send', { ids: ['m9'] });
  const take = async () => {
    const message = await waitForEdits(5);
    return { message, note: JSON.parse(message.match(/\{[\s\S]*\}/)[0]).edits.find((item) => item.id === 'm9') };
  };
  let got = await take();
  // The agent works at the top of the monorepo: the pictures are named from there, and are there.
  assert.deepEqual(got.note.clip, {
    lastedSeconds: 1.7,
    frames: recorded.frames.map((frame) => ({ file: `apps/web/${frame.file}`, atSeconds: frame.at })),
  });
  for (const frame of got.note.clip.frames) assert.ok(existsSync(join(root, frame.file)), frame.file);
  assert.match(got.message, /A "clip" is what the person recorded of the page/);
  assert.ok(got.message.indexOf('A "clip" is what') < got.message.indexOf('"clip": {'));
  // The film the page keeps for the person is not named to the agent.
  assert.doesNotMatch(got.message, /film|webm/i);
  await reportEdits([{ id: 'm9', status: 'applied', note: 'Gave the heading its height.' }]);

  await page('POST', '/api/follow', { id: 'm9', note: 'Better, but the button still moves', clip: clipOf(1) });
  got = await take();
  assert.equal(got.note.clip.frames.length, 1);
  assert.deepEqual(got.note.earlier[0], { person: 'The heading jumps when the page loads', clip: { lastedSeconds: 1.7, frames: [
    { file: `apps/web/${recorded.frames[0].file}`, atSeconds: 0 },
    { file: `apps/web/${recorded.frames[1].file}`, atSeconds: 1.5 },
  ] } });
  // Turned down, the note is about the code as it was: the clips stay with what was asked, and none is asked about.
  await reportEdits([{ id: 'm9', status: 'applied', note: 'Held the button still.' }]);
  await page('POST', '/api/reject', { id: 'm9' });
  got = await take();
  assert.equal(got.note.clip, undefined);
  await reportEdits([{ id: 'm9', status: 'applied', note: 'It reads as before.' }]);
  assert.equal(existsSync(join(app, '.lastword/clips/m9')), false);
});

test('a wait the agent cancels stops at once, and the bridge goes on answering', async () => {
  // Earlier tests left edits that were taken and never reported. Finish them, so that there is nothing to hand over.
  for (;;) {
    const message = await waitForEdits(0);
    if (/Nothing is waiting/.test(message)) break;
    const work = JSON.parse(message.match(/\{[\s\S]*\}/)[0]);
    if (work.edits?.length) await reportEdits(work.edits.map((item) => ({ id: item.id, status: 'applied' })));
    for (const request of work.variations ?? []) await client.callTool({ name: 'submit_variations', arguments: { id: request.id, failed: 'Left over from a test.' } });
  }

  const stop = new AbortController();
  const waiting = client.callTool({ name: 'wait_for_edits', arguments: { timeout_seconds: 60 } }, undefined, { signal: stop.signal });
  await soon(async () => (await hubState()).agent.waiting, 40, 50);
  assert.equal((await hubState()).agent.waiting, true);
  stop.abort();
  await assert.rejects(waiting);
  // The bridge itself has stopped watching: the dev server shows no listening agent.
  await soon(async () => !(await hubState()).agent.waiting, 60, 50);
  assert.equal((await hubState()).agent.waiting, false);
  assert.match(await waitForEdits(0), /Nothing is waiting/);
});

test('what a cancelled wait had already taken is handed to the next one, with what the dev server changed itself', async () => {
  const project = realpathSync(mkdtempSync(join(tmpdir(), 'lw-mcp-cancel-')));
  const taking = Promise.withResolvers();
  const cancelled = Promise.withResolvers();
  let left = { lastWord: [{ file: 'src/App.tsx', did: 'put back as it was', note: 'Quieter' }], edits: [edit('taken', 'Old words', 'New words')], variations: [], again: [] };
  // A hub that is slow to hand its work over, so that the agent can cancel just then.
  const slow = createServer(async (request, response) => {
    const say = (body) => response.end(JSON.stringify(body));
    if (request.url === '/health') say({ id: projectId(project) });
    else if (request.url.startsWith('/agent/events')) response.write(`data: ${JSON.stringify({ work: true })}\n\n`);
    else if (request.url.startsWith('/agent/work')) {
      taking.resolve();
      await cancelled.promise;
      say(left);
      left = { edits: [], variations: [], again: [] };
    } else say({ work: false });
  });
  await new Promise((ready) => slow.listen(0, '127.0.0.1', ready));
  writeFiles(project, { '.lastword/hub.json': { port: slow.address().port, token: 't', pid: process.pid, root: project } });
  const agent = await connect('--root', project);
  try {
    const wait = new AbortController();
    const first = agent.callTool({ name: 'wait_for_edits', arguments: { timeout_seconds: 20 } }, undefined, { signal: wait.signal });
    await taking.promise;
    wait.abort();
    await assert.rejects(first);
    await agent.ping();
    cancelled.resolve();
    const second = await waitForEdits(5, agent);
    assert.match(second, /"id": ?"taken"/);
    assert.match(second, /"lastWordChanged"/);
  } finally {
    await agent.close();
    slow.closeAllConnections();
    slow.close();
  }
});

test('versions of a note are built one at a time: a report is answered once the page has the picture, and each is put back', async () => {
  await page('POST', '/api/edits', { ...edit('m10', 'Old words', ''), kind: 'note', note: 'Try other layouts', versions: { count: 2 } });
  await page('POST', '/api/send', { ids: ['m10'] });
  const take = async () => {
    const message = await waitForEdits(5);
    return { message, note: JSON.parse(message.match(/\{[\s\S]*\}/)[0]).edits.find((item) => item.id === 'm10') };
  };
  const versionsOf = async () => (await hubState()).edits.find((item) => item.id === 'm10').versions;

  let got = await take();
  assert.equal(got.note.note, 'Try other layouts');
  assert.deepEqual(got.note.versions, { count: 2, build: 1 });
  assert.match(got.message, /Build the one "build" numbers now/);
  assert.match(got.message, /report_edits answers once the page has taken its picture/);
  // What the agent is told to do comes before the data.
  assert.ok(got.message.indexOf('Build the one') < got.message.indexOf('"build": 1'));
  const reported = reportEdits([{ id: 'm10', status: 'applied', note: 'A grid of two' }]);
  await soon(async () => (await versionsOf()).waiting === 1, 100, 40);
  await page('PUT', '/api/edits/m10/versions/1', { look: { html: '<div>grid</div>', width: 20, height: 10, mark: 'grid' } });
  assert.match(await reported, /m10: the page has taken the picture of this version\. Its next step, putting it back, is waiting for you\./);

  got = await take();
  assert.deepEqual(got.note.versions, { putBack: true });
  assert.equal('note' in got.note, false);
  // The hub did not see what this agent changed: it goes by what it did itself.
  assert.equal(got.note.madeIsIncomplete, true);
  assert.match(got.message, /A note with "putBack" holds one of its versions in the code: put the code back exactly as it was before the note/);
  assert.doesNotMatch(got.message, /Build the one "build"/);
  assert.match(await reportEdits([{ id: 'm10', status: 'applied' }]), /m10: recorded\. Its next step is waiting for you\./);

  got = await take();
  assert.deepEqual(got.note.versions, { count: 2, build: 2, built: ['A grid of two'] });
  // No page is open to take this one: the hub says so after a moment, and no more are built.
  assert.match(await reportEdits([{ id: 'm10', status: 'applied', note: 'One long column' }]), /m10: no page took a picture of this version/);
  got = await take();
  assert.deepEqual(got.note.versions, { putBack: true });
  assert.match(await reportEdits([{ id: 'm10', status: 'applied' }]), /m10: the code is as it was, and the versions are ready for the person to compare\./);

  const kept = (await hubState()).edits.find((item) => item.id === 'm10');
  assert.equal(kept.status, 'landed');
  assert.deepEqual(kept.versions.list.map((version) => [version.says, version.seen]), [['A grid of two', 'shown'], ['One long column', 'unseen']]);
  assert.equal(kept.versions.dirty, undefined);
  assert.match(await waitForEdits(0), /Nothing is waiting/);
});

test('the bridge answers a ping, and says so when it is asked for something it does not do', async () => {
  await client.ping();
  await assert.rejects(client.request({ method: 'resources/list' }, ListResourcesResultSchema), (error) => error.code === ErrorCode.MethodNotFound);
  const unknown = await client.callTool({ name: 'no_such_tool', arguments: {} });
  assert.equal(unknown.isError, true);
  assert.match(textOf(unknown), /no tool named no_such_tool/);
});

test('on the wire: one message a line, whatever else is sent', async () => {
  const bridge = spawn(process.execPath, [cli, 'mcp', '--root', root], { stdio: ['pipe', 'pipe', 'inherit'] });
  const answers = [];
  const lines = createInterface({ input: bridge.stdout });
  lines.on('line', (line) => answers.push(JSON.parse(line)));
  const answered = async (id) => {
    for (let i = 0; i < 100; i++) {
      const found = answers.find((answer) => answer.id === id);
      if (found) return found;
      await pause(30);
    }
    throw new Error(`no answer to ${id}`);
  };
  const say = (message) => bridge.stdin.write(typeof message === 'string' ? message : `${JSON.stringify(message)}\n`);
  try {
    // What is not a message is passed over, and so is an answer to a question that was never asked.
    say('this is not JSON\n');
    say({ jsonrpc: '2.0', id: 99, result: {} });
    // A version the bridge has not heard of gets the newest one it speaks.
    say({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2999-01-01', capabilities: {}, clientInfo: { name: 'raw', version: '0' } } });
    const hello = (await answered(1)).result;
    assert.equal(hello.protocolVersion, '2025-11-25');
    assert.equal(hello.serverInfo.name, 'lastword');
    assert.deepEqual(hello.capabilities, { tools: {} });
    assert.equal(hello.instructions, INSTRUCTIONS);
    say({ jsonrpc: '2.0', method: 'notifications/initialized' });

    // One it does speak is taken as asked. A message may come in pieces, and several may come as one list.
    say('{"jsonrpc":"2.0","id":2,"method":"initialize","params":{"protocolVersion":"2024-11-05",');
    say('"capabilities":{},"clientInfo":{"name":"raw","version":"0"}}}\n');
    assert.equal((await answered(2)).result.protocolVersion, '2024-11-05');
    say([
      { jsonrpc: '2.0', id: 3, method: 'tools/list' },
      { jsonrpc: '2.0', id: 'four', method: 'tools/call', params: { arguments: {} } },
    ]);
    assert.deepEqual((await answered(3)).result.tools.map((tool) => tool.name), ['wait_for_edits', 'report_edits', 'submit_variations']);
    assert.equal((await answered('four')).error.code, ErrorCode.InvalidParams);
    // Nothing was said that was not an answer to one of these.
    assert.deepEqual(answers.map((answer) => answer.id), [1, 2, 3, 'four']);
  } finally {
    // The client going away ends the bridge.
    const ended = new Promise((resolve) => bridge.once('exit', resolve));
    bridge.stdin.end();
    assert.equal(await ended, 0);
  }
});

test('lastword status names each running dev server, its agent and the edits it holds', async () => {
  await page('POST', '/api/edits', edit('counted', 'Old words', 'Counted words'));
  const { stdout } = await promisify(execFile)(process.execPath, [cli, 'status', '--root', root]);
  assert.match(stdout, new RegExp(`^apps/web  port ${hub.port}  no agent listening  .*1 pending`));
});

test('two looks for dev servers at once share one, and open one link to a hub', async () => {
  // The bridge looks on a timer and whenever the agent waits; both can come at once.
  const hubs = new Hubs(root);
  try {
    const [first, second] = await Promise.all([hubs.discover(), hubs.discover()]);
    assert.equal(first.length, 1);
    // A second link to the same hub would replace the first in the list and leave its stream open.
    assert.equal(second[0], first[0]);
  } finally {
    await hubs.close();
  }
});
