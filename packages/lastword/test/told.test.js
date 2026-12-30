import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { Changes, followHub, tellsWithin } from '../dist/follow.js';
import { DevServers } from '../dist/hub/devservers.js';
import { findHub } from '../dist/hub/ensure.js';
import { demoCopy, folder, pause, stampOf, talkTo, until, writeFiles } from './support.js';

test('each write has a number, and a dev server that was away hears what it missed', () => {
  const servers = new DevServers();
  assert.equal(servers.wrote([{ file: 'a.tsx' }]), 1);
  assert.equal(servers.wrote([]), 1);
  const heard = [];
  const stop = servers.listen((event) => heard.push(event), 'vite', servers.run, 0);
  assert.deepEqual(heard, [{ number: 1, files: [{ file: 'a.tsx' }] }]);
  assert.equal(servers.wrote([{ file: 'b.css', event: 'add' }]), 2);
  assert.equal(heard.length, 2);
  assert.deepEqual({ ...servers.state(), run: '' }, { run: '', written: 2, taken: 0, takenAt: 0, ago: 0, by: 'vite' });
  servers.took(2, 5);
  servers.took(1, 9);
  servers.took(7, 9);
  assert.deepEqual([servers.state().taken, servers.state().takenAt], [2, 5]);
  // Told once more, as one write, for a page that did not get them.
  assert.equal(servers.again(0), 3);
  assert.deepEqual(heard[2], { number: 3, files: [{ file: 'a.tsx' }, { file: 'b.css', event: 'add' }], again: true });
  stop();
  assert.equal(servers.state().by, undefined);
  // One that never listened to a hub reads the files as they are.
  const first = [];
  servers.listen((event) => first.push(event), 'vite', '', undefined);
  assert.deepEqual(first, []);
  // One that listened to the hub before this one missed all that this one wrote, whatever number it had come to.
  const late = [];
  servers.listen((event) => late.push(event.number), 'vite', 'another', 50);
  assert.deepEqual(late, [1, 2, 3]);
});

test('a dev server that outlives its hub hears what the next one wrote before it listened again', async () => {
  const root = folder('two-hubs');
  mkdirSync(join(root, '.lastword'), { recursive: true });
  const heard = [];
  const servers = [];
  const end = (server) => {
    server.close();
    server.closeAllConnections();
  };
  /** A hub as far as a dev server meets it. */
  const hub = async () => {
    const devServers = new DevServers();
    const server = createServer((request, response) => {
      const query = new URL(request.url, 'http://localhost').searchParams;
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      const tell = (message) => response.write(`data: ${JSON.stringify(message)}\n\n`);
      tell({ hello: devServers.state() });
      devServers.listen(tell, 'vite', query.get('run') ?? '', query.has('since') ? Number(query.get('since')) : undefined);
    });
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    servers.push(server);
    return { servers: devServers, server, port: server.address().port };
  };
  const found = ({ port }) => writeFileSync(join(root, '.lastword', 'hub.json'), JSON.stringify({ port, token: 'x', pid: process.pid, version: '0', root }));

  const one = await hub();
  one.servers.wrote([{ file: 'before.tsx' }]);
  found(one);
  const following = followHub(root, 'vite', (event, run) => heard.push([run === one.servers.run ? 'one' : 'two', event.number, event.files[0].file]));
  try {
    await until(() => one.servers.state().by, 'it to listen');
    one.servers.wrote([{ file: 'a.tsx' }]);
    await until(() => heard.length === 1, 'the write to be told');

    const two = await hub();
    // Written as it starts, before the dev server has found it.
    two.servers.wrote([{ file: 'put-back.tsx' }]);
    found(two);
    end(one.server);
    await until(() => heard.length === 2, 'what the next hub wrote to be told');
    two.servers.wrote([{ file: 'b.tsx' }]);
    await until(() => heard.length === 3, 'its next write to be told');
    assert.deepEqual(heard, [['one', 2, 'a.tsx'], ['two', 1, 'put-back.tsx'], ['two', 2, 'b.tsx']]);
  } finally {
    following.stop();
    servers.forEach(end);
  }
});

test('a dev server drops what it cannot read of the stream, and hears what comes after', async () => {
  const root = folder('bad-stream');
  const devServers = new DevServers();
  // Whatever answers at the port the hub file names: it says what no hub says, and then what a hub does.
  const server = createServer((request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const data of ['<html>', '{"number":', 'null', '7', '"words"']) response.write(`data: ${data}\n\n`);
    const tell = (message) => response.write(`data: ${JSON.stringify(message)}\n\n`);
    tell({ hello: devServers.state() });
    devServers.listen(tell, 'vite');
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  writeFiles(root, { '.lastword/hub.json': { port: server.address().port, token: 'x', pid: process.pid, root } });
  const heard = [];
  const following = followHub(root, 'vite', (event) => heard.push(event.files[0].file));
  try {
    await until(() => devServers.state().by, 'it to listen');
    devServers.wrote([{ file: 'a.tsx' }]);
    await until(() => heard.length === 1, 'the write to be told');
    assert.deepEqual(heard, ['a.tsx']);
  } finally {
    following.stop();
    server.close();
    server.closeAllConnections();
  }
});

test('the writes of another hub are counted from the start', () => {
  const root = folder('start-over');
  writeFiles(root, { 'a.css': 'one', 'b.css': 'one' });
  const pathOf = (file) => join(root, file);
  const changes = new Changes();
  changes.expect({ number: 50, files: [{ file: 'a.css' }] }, pathOf);
  changes.startOver();
  changes.expect({ number: 1, files: [{ file: 'b.css' }] }, pathOf);
  assert.deepEqual(changes.pass(pathOf('b.css')), { on: true, told: 1, taken: 1 });
});

test('a write that the hub and the watcher both tell of is handed on once, whichever comes first', () => {
  const root = folder('changes');
  writeFiles(root, { 'a.css': 'one', 'b.css': 'one' });
  const pathOf = (file) => join(root, file);
  const changes = new Changes();
  const tell = (number, file, more = {}) => changes.expect({ number, files: [{ file }], ...more }, pathOf);

  // The hub first, then the watcher.
  assert.deepEqual(tell(1, 'a.css'), [{ path: pathOf('a.css'), event: 'change' }]);
  assert.deepEqual(changes.pass(pathOf('a.css')), { on: true, told: 1, taken: 1 });
  assert.deepEqual(changes.pass(pathOf('a.css')), { on: false, taken: 1 });
  // The watcher first, then the hub.
  writeFiles(root, { 'a.css': 'two' });
  assert.equal(changes.pass(pathOf('a.css')).on, true);
  tell(2, 'a.css');
  assert.deepEqual(changes.pass(pathOf('a.css')), { on: false, told: 2, taken: 2 });
  // Something else in the file is always handed on.
  writeFiles(root, { 'a.css': 'three' });
  assert.equal(changes.pass(pathOf('a.css')).on, true);
  // Without the hub, Vite does what it does: a file saved twice with the same in it is handed on twice.
  assert.equal(changes.pass(pathOf('b.css')).on, true);
  assert.equal(changes.pass(pathOf('b.css')).on, true);
  // Told once more for a page that missed it: handed on, though nothing is new.
  tell(3, 'a.css', { again: true });
  assert.deepEqual(changes.pass(pathOf('a.css')), { on: true, told: 3, taken: 3 });
  // Two writes of one file before the first came by: one change carries both.
  tell(4, 'a.css');
  tell(5, 'a.css');
  assert.equal(changes.taken(), 3);
  assert.deepEqual(changes.pass(pathOf('a.css')), { on: false, told: 5, taken: 5 });
  // A write of two files is taken when both came by.
  changes.expect({ number: 6, files: [{ file: 'a.css' }, { file: 'b.css' }] }, pathOf);
  assert.deepEqual(changes.pass(pathOf('a.css')), { on: false, told: 6, more: true, taken: 5 });
  assert.equal(changes.waits(6), true);
  assert.deepEqual(changes.pass(pathOf('b.css')), { on: false, told: 6, taken: 6 });
});

test('how soon the system tells of a saved file is measured in a few seconds at most, and leaves nothing behind', async () => {
  const dir = join(folder('probe'), '.lastword');
  const began = Date.now();
  // Which of the two it is depends on the computer that runs the test.
  assert.equal(typeof (await tellsWithin(dir, 250)), 'boolean');
  assert.ok(Date.now() - began < 5000, `it took ${Date.now() - began} ms`);
  assert.deepEqual(readdirSync(dir), []);
  // Nobody waits for longer than a file could take.
  assert.equal(await tellsWithin(dir, 0), false);
});

const closing = [];
after(async () => {
  for (const close of closing) await close().catch(() => undefined);
});

/** The Vite demo's dev server on a copy, with its watcher as `watch` says, and what it sent its pages. */
async function vite(watch) {
  const root = demoCopy('vite-demo');
  const cwd = process.cwd();
  process.chdir(root);
  const { resolve } = createRequire(join(root, 'package.json'));
  const { createServer } = await import(pathToFileURL(resolve('vite')).href);
  Object.assign(process.env, { LASTWORD_AGENT: 'off' });
  const server = await createServer({ root, logLevel: 'silent', server: { port: 0, watch } });
  await server.listen();
  process.chdir(cwd);
  const hub = await until(() => findHub(root), 'the hub');
  closing.push(async () => {
    await server.close();
    process.kill(hub.pid);
  });
  const sent = [];
  const { hot } = server.environments.client;
  const send = hot.send.bind(hot);
  hot.send = (...args) => {
    sent.push(typeof args[0] === 'string' ? { type: 'custom', event: args[0], data: args[1] } : args[0]);
    return send(...args);
  };
  const url = server.resolvedUrls.local[0];
  const get = async (path) => (await fetch(url + path)).text();
  const call = talkTo(hub);
  await until(async () => (await call('GET', '/api/state')).code.by === 'vite', 'Vite to listen to the hub');
  return { root, address: url, sent, get, call, updates: () => sent.filter((one) => one.type === 'update') };
}

const heading = (root, after) => ({
  id: `t${Date.now()}`,
  kind: 'text',
  page: '/',
  target: { callers: [], tag: 'h1', parent: stampOf(readFileSync(join(root, 'src/App.tsx'), 'utf8'), 'src/App.tsx', '<h1') },
  before: 'Unlock the power of seamless invoicing',
  after,
  reach: 0,
  status: 'pending',
  createdAt: 0,
  updatedAt: 0,
});

test('Vite is told of a text the hub writes while its watcher is off, and the page is told which write its update is', async () => {
  const { root, sent, get, call, updates } = await vite(null);
  assert.match(await get(''), /window\.__lastWordCode=\{"run":"","has":0\}.*@lastword\/bridge\.js/s);
  assert.match(await get('@lastword/bridge.js'), /createHotContext/);
  await get('src/main.tsx');
  assert.match(await get('src/App.tsx'), /Unlock the power/);

  // A file saved behind Vite's back stays as it was until a page is loaded: then it is as it is on disk.
  const css = join(root, 'src/styles.css');
  await get('src/styles.css');
  writeFileSync(css, readFileSync(css, 'utf8').replace('max-width: 960px', 'max-width: 777px'));
  await pause(400);
  assert.doesNotMatch(await get('src/styles.css'), /777px/);
  assert.equal(sent.length, 0);
  await get('');
  assert.match(await get('src/styles.css'), /777px/);
  await until(() => updates().length === 1, 'an open page to be told');
  await get('');
  await pause(100);
  assert.equal(updates().length, 1, 'it is told once');
  sent.length = 0;

  const edit = heading(root, 'Invoices that send themselves');
  await call('POST', '/api/edits', edit);
  const began = performance.now();
  await call('POST', '/api/send', { ids: [edit.id] });
  await until(() => updates().length, 'the update');
  const took = performance.now() - began;
  assert.match(readFileSync(join(root, 'src/App.tsx'), 'utf8'), /Invoices that send themselves/);
  assert.match(await get('src/App.tsx'), /Invoices that send themselves/);
  const state = await until(async () => {
    const now = await call('GET', '/api/state');
    return now.code.taken === 1 && now;
  }, 'the hub to hear that Vite took it');
  assert.equal(state.code.written, 1);
  assert.equal(state.edits[0].code, 1);
  // The page hears the number first, then gets the update of that moment.
  const told = sent.find((one) => one.event === 'lastword:told');
  assert.deepEqual({ ...told.data, run: '' }, { run: '', upTo: 1, timestamp: updates()[0].updates[0].timestamp, none: false });
  assert.ok(sent.indexOf(told) < sent.indexOf(updates()[0]));
  assert.equal(updates().length, 1);
  // A page loaded from now on is told that it has the write.
  assert.match(await get(''), /"has":1\}/);
  assert.ok(took < 1500, `the update came ${Math.round(took)} ms after the edit was sent`);

  // Told once more, for a page that missed it: Vite sends the update again.
  assert.deepEqual(await call('POST', '/api/again', { since: 0 }), { number: 2 });
  await until(() => updates().length === 2, 'the update, again');
});

test('a version that changes several files is one update, going in and coming out', async () => {
  const { root, address, sent, get, call, updates } = await vite(null);
  for (const path of ['', 'src/main.tsx', 'src/App.tsx', 'src/styles.css']) await get(path);
  // A style sheet is put in the page when the bridge says: at once, unless components come with it.
  assert.match(await (await fetch(`${address}src/styles.css`, { headers: { accept: '*/*', 'sec-fetch-dest': 'script' } })).text(), /\n;\(globalThis\.__lastWordSheet \?\? .*\)\(\(\) => __vite__updateStyle\(__vite__id, __vite__css\)\)\n/);
  const app = readFileSync(join(root, 'src/App.tsx'), 'utf8');
  const changes = [
    { file: 'src/App.tsx', from: "import { Card } from './components/Card';", to: "import { Card } from './components/Card';\nimport { Tally } from './components/Tally';" },
    { file: 'src/App.tsx', from: '<div className="grid">', to: '<div className="grid"><Tally />' },
    { file: 'src/styles.css', from: 'max-width: 960px', to: 'max-width: 777px' },
    { file: 'src/components/Tally.tsx', from: '', to: 'export const Tally = () => <b>new</b>;\n' },
  ];
  await call('POST', '/api/edits', { ...heading(root, ''), id: 'v1', kind: 'note', note: 'Other ways', versions: { count: 2 } });
  await call('POST', '/api/send', { ids: ['v1'] });
  await call('GET', '/agent/work?agent=mine');
  await call('POST', '/agent/results?agent=mine', { results: [{ id: 'v1', status: 'applied', versions: [{ says: 'One', changes }] }] });
  sent.length = 0;

  const show = async (version) => {
    const { code } = await call('POST', '/api/versions/show', { id: 'v1', version, tab: 'a', page: '/' });
    await until(async () => (await call('GET', '/api/state')).code.taken === code, 'Vite to take the version');
    return updates().at(-1).updates.map(({ path }) => path).sort();
  };
  const both = ['/src/App.tsx', '/src/styles.css'];
  assert.deepEqual((await show(1)).filter((path) => both.includes(path)), both);
  assert.equal(updates().length, 1);
  assert.match(await get('src/App.tsx'), /Tally/);
  await get('src/components/Tally.tsx');
  assert.deepEqual((await show(0)).filter((path) => both.includes(path)), both);
  assert.equal(updates().length, 2);
  assert.equal(readFileSync(join(root, 'src/App.tsx'), 'utf8'), app);
  assert.equal(sent.some((one) => one.type === 'full-reload'), false);
});

test('with a watcher that works, the page still gets one update for a write', async () => {
  const { root, get, call, updates } = await vite({ usePolling: true, interval: 50 });
  await get('');
  await get('src/main.tsx');
  await get('src/App.tsx');
  const edit = heading(root, 'Paid on time, every time');
  await call('POST', '/api/edits', edit);
  await call('POST', '/api/send', { ids: [edit.id] });
  await until(() => updates().length, 'the update');
  // Long enough for the watcher to have seen the same write.
  await pause(600);
  assert.equal(updates().length, 1);
  assert.match(await get('src/App.tsx'), /Paid on time/);
  // A change the person makes themselves comes through the watcher, as ever.
  const file = join(root, 'src/App.tsx');
  writeFileSync(file, readFileSync(file, 'utf8').replace('Paid on time, every time', 'Typed by hand'));
  await until(() => updates().length === 2, 'the update for a file the person saved');
  assert.match(await get('src/App.tsx'), /Typed by hand/);
});
