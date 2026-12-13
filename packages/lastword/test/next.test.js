import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { findHub, hubFile } from '../dist/hub/ensure.js';
import { withLastWord } from '../dist/next.js';

const started = [];
const storybook = process.env.STORYBOOK;

after(() => {
  if (storybook === undefined) delete process.env.STORYBOOK;
  else process.env.STORYBOOK = storybook;
  for (const pid of started) {
    try {
      process.kill(pid);
    } catch {
      // Already gone.
    }
  }
});

const project = () => realpathSync(mkdtempSync(join(tmpdir(), 'lw-next-')));
const theirs = { reactStrictMode: true, turbopack: { rules: { '*.svg': { loaders: ['their-loader'] } } } };

test('next dev gets the loader beside the rules the app has, and a hub is started', async () => {
  delete process.env.STORYBOOK;
  const root = project();
  const config = await withLastWord(theirs, { root, agent: false, direct: false })('phase-development-server', {});
  const hub = await findHub(root);
  started.push(hub.pid);
  assert.equal(config.reactStrictMode, true);
  assert.deepEqual(Object.keys(config.turbopack.rules), ['*.svg', '*.tsx', '*.jsx']);
  assert.match(config.turbopack.rules['*.tsx'].loaders[0].loader, /loader\.cjs$/);
  assert.equal(typeof config.webpack, 'function');
});

test('a build gets the config as it was written, and nothing is started', async () => {
  delete process.env.STORYBOOK;
  const root = project();
  for (const phase of ['phase-production-build', 'phase-production-server', 'phase-test', 'phase-export']) {
    assert.equal(await withLastWord(theirs, { root })(phase, {}), theirs);
  }
  // A config that is a function is asked with the phase it was called for.
  assert.deepEqual(await withLastWord((phase) => ({ phase }), { root })('phase-production-build', {}), { phase: 'phase-production-build' });
  assert.equal(existsSync(hubFile(root)), false);
});

test('Storybook, which reads the config as next dev does, gets it as it was written too', async () => {
  process.env.STORYBOOK = 'true';
  const root = project();
  assert.equal(await withLastWord(theirs, { root })('phase-development-server', {}), theirs);
  assert.equal(existsSync(hubFile(root)), false);
});
