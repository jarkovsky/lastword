import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { findHub, hubFile } from '../dist/hub/ensure.js';
import { withLastWord } from '../dist/next.js';
import { folder, pageFrom, writeFiles } from './support.js';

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

const theirs = { reactStrictMode: true, turbopack: { rules: { '*.svg': { loaders: ['their-loader'] } } } };

test('next dev gets the loader beside the rules the app has, and a hub is started', async () => {
  delete process.env.STORYBOOK;
  const root = folder('next');
  const config = await withLastWord(theirs, { root, agent: false, direct: false })('phase-development-server', {});
  const hub = await findHub(root);
  started.push(hub.pid);
  assert.equal(config.reactStrictMode, true);
  assert.deepEqual(config.turbopack.rules['*.svg'], theirs.turbopack.rules['*.svg']);
  // Next.js reads JSX in a plain `.js` file as well: its own docs write a root layout in one.
  for (const files of ['*.tsx', '*.jsx', '*.js']) assert.match(config.turbopack.rules[files][0].loaders[0].loader, /loader\.cjs$/);
  const { module } = config.webpack({ module: { rules: [] } }, {});
  const taken = ['app/layout.js', 'app/page.jsx', 'app/page.tsx', 'lib/data.ts', 'styles.css'].filter((file) => module.rules[0].test.test(file));
  assert.deepEqual(taken, ['app/layout.js', 'app/page.jsx', 'app/page.tsx']);
});

test('the hosts Next.js lets load the dev server are named to the hub, with those the wrapper was given', async () => {
  delete process.env.STORYBOOK;
  const root = folder('next');
  const allowedDevOrigins = ['dev.test', '*.preview.test', '**.deep.test', 'pr-*.star.test'];
  await withLastWord({ allowedDevOrigins }, { root, agent: false, direct: false, origins: ['app.test'] })('phase-development-server', {});
  const hub = await findHub(root);
  started.push(hub.pid);
  const page = pageFrom(hub);
  for (const origin of ['http://app.test:3000', 'http://dev.test:3000', 'https://mine.preview.test', 'https://a.b.deep.test']) assert.equal((await page(origin)).status, 200, origin);
  // A pattern with a `*` in the middle of it has no form the hub takes.
  for (const origin of ['http://below.dev.test', 'https://pr-12.star.test', 'https://example.com']) assert.equal((await page(origin)).status, 403, origin);
});

test('a rule the app has for the same files still runs, after the loader', async () => {
  delete process.env.STORYBOOK;
  const root = folder('next');
  const one = { loaders: ['one-loader'], condition: 'browser' };
  const rules = { '*.svg': { loaders: ['svg-loader'] }, '*.tsx': one, '*.jsx': ['short-loader', one] };
  const config = await withLastWord({ turbopack: { rules } }, { root, agent: false, direct: false })('phase-development-server', {});
  started.push((await findHub(root)).pid);
  const { '*.tsx': tsx, '*.jsx': jsx, ...rest } = config.turbopack.rules;
  assert.match(tsx[0].loaders[0].loader, /loader\.cjs$/);
  assert.deepEqual(tsx.slice(1), [one]);
  assert.deepEqual(jsx.slice(1), ['short-loader', one]);
  assert.deepEqual(rest['*.svg'], rules['*.svg']);
  // Rules run in the order they are written.
  assert.ok(Object.keys(config.turbopack.rules).indexOf('*.tsx') < Object.keys(config.turbopack.rules).indexOf('*.svg'));
});

test('Next.js 15 gets one rule for a file, in the form it takes, with the loader before those of the app', async (t) => {
  delete process.env.STORYBOOK;
  const root = writeFiles(folder('next-15'), { 'node_modules/next/package.json': { name: 'next', version: '15.5.31' } });
  const theirs = { '*.svg': { loaders: ['svg-loader'], as: '*.js' }, '*.tsx': ['one-loader'], '*.jsx': { browser: { loaders: ['one-loader'] } } };
  const warned = t.mock.method(console, 'warn', () => undefined);
  const config = await withLastWord({ turbopack: { rules: theirs } }, { root, agent: false, direct: false })('phase-development-server', {});
  started.push((await findHub(root)).pid);
  const { '*.tsx': tsx, '*.js': js, ...rest } = config.turbopack.rules;
  assert.equal(tsx.foreign, false);
  assert.equal(tsx.default.as, '*.tsx');
  // It runs them from the last to the first.
  assert.equal(tsx.default.loaders[0], 'one-loader');
  assert.match(tsx.default.loaders[1].loader, /loader\.cjs$/);
  assert.equal(js.default.loaders.length, 1);
  // One with conditions cannot be put together with another, so it stays as it is, and that is said.
  assert.deepEqual(rest, { '*.svg': theirs['*.svg'], '*.jsx': theirs['*.jsx'] });
  assert.equal(warned.mock.calls.filter((call) => /\*\.jsx has conditions/.test(call.arguments[0])).length, 1);
});

test('a build gets the config as it was written, and nothing is started', async () => {
  delete process.env.STORYBOOK;
  const root = folder('next');
  for (const phase of ['phase-production-build', 'phase-production-server', 'phase-test', 'phase-export']) {
    assert.equal(await withLastWord(theirs, { root })(phase, {}), theirs);
  }
  // A config that is a function is asked with the phase it was called for.
  assert.deepEqual(await withLastWord((phase) => ({ phase }), { root })('phase-production-build', {}), { phase: 'phase-production-build' });
  assert.equal(existsSync(hubFile(root)), false);
});

test('Storybook gets the config as it was written', async () => {
  process.env.STORYBOOK = 'true';
  const root = folder('next');
  assert.equal(await withLastWord(theirs, { root })('phase-development-server', {}), theirs);
  assert.equal(existsSync(hubFile(root)), false);
});
