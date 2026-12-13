import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { dependOn, ensureHub, hubFile } from '../dist/hub/ensure.js';
import { startHub } from '../dist/hub/server.js';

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

test('a dev server that finds a hub on its way out waits for it to go, and starts another', async () => {
  const root = mkdtempSync(join(tmpdir(), 'be-ensure-'));
  // A hub between deciding to stop and being gone: it still answers, and takes on nobody.
  const leaving = await startHub(root, { onParent: () => false });
  mkdirSync(join(root, '.better-editor'), { recursive: true });
  writeFileSync(hubFile(root), JSON.stringify({ port: leaving.port, token: leaving.token, pid: process.pid, root }));
  assert.equal(await dependOn(leaving, process.pid), false);
  setTimeout(() => void leaving.close(), 300);

  const hub = await ensureHub(root);
  started.push(hub.pid);
  assert.notEqual(hub.pid, process.pid);
  assert.equal((await fetch(`http://127.0.0.1:${hub.port}/health`)).status, 200);
  // It comes back where the old one was, so an open page still finds it.
  assert.equal(hub.port, leaving.port);
  assert.equal(hub.token, leaving.token);
  // Asked again, the running hub takes this process on and is returned as it is.
  assert.equal((await ensureHub(root)).pid, hub.pid);
});
