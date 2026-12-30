import assert from 'node:assert/strict';
import { after, afterEach, test } from 'node:test';
import { createServer, resolveConfig } from 'vite';
import { findHub } from '../dist/hub/ensure.js';
import lastWord from '../dist/vite.js';
import { folder, pageFrom, until } from './support.js';

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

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

/** Whether Vite uses the plugin when it runs a command with this environment. */
async function used(command, environment = {}) {
  process.env = { ...saved, ...environment };
  const config = await resolveConfig({ configFile: false, logLevel: 'silent', root: folder('vite'), plugins: [lastWord()] }, command);
  return config.plugins.filter((plugin) => plugin.name.startsWith('lastword')).length;
}

test('the plugin is there in the dev server, and in no build', async () => {
  assert.equal(await used('serve'), 2);
  assert.equal(await used('build'), 0);
});

test('Vitest and Storybook, which serve through Vite as well, meet the app as it is', async () => {
  assert.equal(await used('serve', { VITEST: 'true' }), 0);
  assert.equal(await used('serve', { STORYBOOK: 'true' }), 0);
});

test('only the components of the app are stamped', () => {
  const [plugin] = lastWord();
  plugin.configResolved({ root: '/app' });
  const code = 'export const A = () => <p>Hi</p>;';
  const transform = (id, name = 'client') => plugin.transform.call({ environment: { name } }, code, id);
  assert.match(transform('/app/src/A.tsx?t=1').code, /<p data-lw="src\/A\.tsx:1:24">/);
  for (const id of ['/app/src/a.ts', '/app/node_modules/ui/A.jsx', '/elsewhere/A.tsx']) assert.equal(transform(id), null, id);
  // Only a page has to say which code of a file it ran.
  assert.match(transform('/app/src/A.tsx').code, /__lastWordRan/);
  assert.doesNotMatch(transform('/app/src/A.tsx', 'ssr').code, /__lastWordRan/);
});

test('a Vite that is too old runs the app without the editor, and says so', () => {
  const [plugin] = lastWord();
  const warnings = [];
  plugin.configResolved({ root: '/app' });
  plugin.configureServer({ config: { logger: { warn: (text) => warnings.push(text) } } });
  assert.deepEqual(warnings, ['Last Word needs Vite 6 or newer. Your app runs without the editor.']);
  assert.equal(plugin.transform.call({}, 'export const A = () => <p>Hi</p>;', '/app/src/A.tsx'), null);
});

test('the hosts Vite serves the app under are named to the hub, with those the plugin was given', async () => {
  const root = folder('vite-hosts');
  const plugins = [lastWord({ agent: false, direct: false, origins: ['app.test'] })];
  const server = await createServer({ configFile: false, logLevel: 'silent', root, plugins, server: { middlewareMode: true, ws: false, watch: null, allowedHosts: ['.tunnel.test', 'shop.test'] } });
  try {
    const hub = await until(() => findHub(root), 'the hub');
    started.push(hub.pid);
    const page = pageFrom(hub);
    for (const origin of ['http://app.test:5173', 'https://tunnel.test', 'https://mine.tunnel.test', 'http://shop.test:5173']) assert.equal((await page(origin)).status, 200, origin);
    for (const origin of ['http://below.shop.test', 'https://example.com']) assert.equal((await page(origin)).status, 403, origin);
  } finally {
    await server.close();
  }
});
