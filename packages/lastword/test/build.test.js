import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { demoCopy } from './support.js';

/** Where this repository is. Next.js writes it into what it builds, and the folder may well be called lastword. */
const here = fileURLToPath(new URL('../../..', import.meta.url)).replace(/\/$/, '');

/** Builds a copy of a demo as its `build` script does, and gives the files it made in `output` by their path. */
function build(name, [tool, ...args], output) {
  const root = demoCopy(name);
  const env = { ...process.env, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1' };
  execFileSync(process.execPath, [join('node_modules', tool), ...args], { cwd: root, env, stdio: 'pipe' });
  assert.equal(existsSync(join(root, '.lastword')), false, 'no hub is started');
  return readdirSync(join(root, output), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(root.length + 1))
    // What the type check keeps for the next build names the types of the config file, and is not part of the app.
    .filter((path) => !path.startsWith('.next/cache/'))
    .map((path) => [path, readFileSync(join(root, path), 'utf8').replaceAll(here, '')]);
}

/** Checks that some file holds the words of the page, and that none holds anything of Last Word. */
function holdsOnlyTheApp(files, words) {
  assert.ok(files.some(([, code]) => code.includes(words)), `the output holds "${words}"`);
  assert.deepEqual(files.filter(([, code]) => /last-?word|data-lw|__lw/i.test(code)).map(([path]) => path), []);
}

describe('a production build holds nothing of Last Word', () => {
  test('of a Vite app', () => {
    holdsOnlyTheApp(build('vite-demo', ['vite/bin/vite.js', 'build'], 'dist'), 'Unlock the power of seamless invoicing');
  });

  test('of a Next.js app', () => {
    holdsOnlyTheApp(build('next-demo', ['next/dist/bin/next', 'build'], '.next'), 'Revolutionize the way you get paid');
  });
});
