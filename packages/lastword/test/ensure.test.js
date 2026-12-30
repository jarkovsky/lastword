import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { dependOn, ensureHub, hubFile, readHubFile } from '../dist/hub/ensure.js';
import { startHub } from '../dist/hub/server.js';
import { folder, pageFrom, writeFiles } from './support.js';

const started = [];

after(() => {
  for (const pid of started) {
    try {
      process.kill(pid);
    } catch {
      // Already gone.
    }
  }
});

test('a dev server that finds a hub on its way out waits, and starts another', async () => {
  const root = folder('ensure');
  // A hub between deciding to stop and being gone: it still answers, and takes on nobody.
  const leaving = await startHub(root, { onParent: () => false });
  writeFileSync(hubFile(root), JSON.stringify({ port: leaving.port, token: leaving.token, pid: process.pid, root }));
  assert.equal(await dependOn(leaving, process.pid), false);
  setTimeout(() => void leaving.close(), 300);

  const hub = await ensureHub(root, { agent: false });
  started.push(hub.pid);
  assert.notEqual(hub.pid, process.pid);
  assert.equal((await fetch(`http://127.0.0.1:${hub.port}/health`)).status, 200);
  // It comes back where the old one was, so an open page still finds it.
  assert.equal(hub.port, leaving.port);
  assert.equal(hub.token, leaving.token);
  // Asked again, the running hub takes this process on and is returned as it is.
  assert.equal((await ensureHub(root)).pid, hub.pid);
});

test('a hub file that does not read as one a hub wrote gives a hub with a token of its own, on this machine', async () => {
  const token = 'ab'.repeat(24);
  // The file lies in the project, and is read as it is. An empty token would be held by a request that sends none,
  // and what stands for a port may name anything that a server can listen on.
  const files = [{ token: '' }, { token: 'guess' }, { token: `${token}0` }, { token: 7 }, { token }, { token, port: { port: 0, host: '::1' } }, { token, port: '0' }, { token, port: 80 }, { token, port: 70_000 }, { token, port: 5173.5 }];
  for (const file of files) {
    const root = writeFiles(folder('ensure-file'), { '.lastword/hub.json': { port: 1, ...file, pid: 1, root: 'elsewhere' } });
    const hub = await ensureHub(root, { agent: false });
    started.push(hub.pid);
    const said = JSON.stringify(file);
    // Only a token that is whole is kept. The hub answers nobody without the one it has.
    assert.equal(hub.token, file.token === token ? token : hub.token.match(/^[0-9a-f]{48}$/)?.[0], said);
    assert.ok(Number.isInteger(hub.port) && hub.port >= 1024, said);
    const state = `http://127.0.0.1:${hub.port}/api/state`;
    assert.equal((await fetch(state)).status, 401, said);
    assert.equal((await fetch(state, { headers: { 'x-lastword-token': String(file.token) } })).status, file.token === token ? 200 : 401, said);
    process.kill(hub.pid);
  }
});

test('a hub file with no port to ask at, or no token to give, reads as no hub file', () => {
  const root = folder('ensure-not-a-hub');
  const written = (info) => {
    writeFiles(root, { '.lastword/hub.json': JSON.stringify({ pid: process.pid, root, ...info }) });
    return readHubFile(root);
  };
  assert.equal(written({ port: 4321, token: 'a'.repeat(48) }).port, 4321);
  // The port becomes part of an address. Anything but a number would name another place to send the token to.
  assert.equal(written({ port: '80@example.com', token: 'a'.repeat(48) }), null);
  assert.equal(written({ port: 0, token: 'a'.repeat(48) }), null);
  assert.equal(written({ port: 70000, token: 'a'.repeat(48) }), null);
  assert.equal(written({ port: 4321 }), null);
  assert.equal(written({ port: 4321, token: 7 }), null);
});

test('a dev server names the hosts its app is opened under, to the hub it starts and to one it joins', async () => {
  const root = folder('ensure-origins');
  const hub = await ensureHub(root, { agent: false, origins: ['app.test', '*.tunnel.test'] });
  started.push(hub.pid);
  const page = pageFrom(hub);
  const answers = async (...origins) => Promise.all(origins.map(async (origin) => (await page(origin)).status));
  assert.deepEqual(await answers('http://app.test:5173', 'https://mine.tunnel.test', 'http://joined.test:3000', 'https://example.com'), [200, 200, 403, 403]);

  // Another dev server of the project finds the hub running, and names its own.
  assert.equal((await ensureHub(root, { origins: ['joined.test'] })).pid, hub.pid);
  assert.deepEqual(await answers('http://app.test:5173', 'https://mine.tunnel.test', 'http://joined.test:3000', 'https://example.com'), [200, 200, 200, 403]);
});

test('dev servers that start at the same moment share one hub', async () => {
  const root = folder('ensure-many');
  const hubs = await Promise.all(Array.from({ length: 5 }, () => ensureHub(root, { agent: false })));
  started.push(...hubs.map((hub) => hub.pid));
  assert.equal(new Set(hubs.map((hub) => hub.pid)).size, 1);
  assert.equal(readHubFile(root).pid, hubs[0].pid);
});
