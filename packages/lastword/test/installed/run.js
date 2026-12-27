import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { hubUrl, readHubFile } from '../../dist/hub/ensure.js';
import { until, writeFiles } from '../support.js';
import { retype } from '../browser/support/input.js';

/**
 * Last Word as someone meets it who installs it from npm: `node test/installed/run.js <package.tgz> vite@7 [--webpack]`.
 * Makes a new app outside this workspace on that version of Vite or Next.js, installs the packed package with npm, runs
 * `setup`, checks the types of the config, retypes a heading in a real browser, and builds the app. It takes about a minute.
 */

const [tarball, framework, ...flags] = process.argv.slice(2);
const [kind, version] = framework.split('@');
const HEADING = 'Unlock the power of seamless invoicing';
const BETTER = 'Get paid sooner';

/** The versions that go with a framework of that age, as its own starter had them. */
const REACT = { 'vite@5': '18', 'vite@6': '18', 'next@14': '18' }[framework] ?? '19';
const PLUGIN = { 5: '4', 6: '4', 7: '5' }[version] ?? '6';

const types = { typescript: '^5.9.0', '@types/node': '^24.0.0', '@types/react': `^${REACT}.0.0`, '@types/react-dom': `^${REACT}.0.0` };
const react = { react: `^${REACT}.0.0`, 'react-dom': `^${REACT}.0.0` };
const compiler = { target: 'es2022', module: 'esnext', moduleResolution: 'bundler', jsx: 'react-jsx', strict: true, noEmit: true, lib: ['es2022', 'dom', 'dom.iterable'], types: ['node'] };
// The types of the package are checked as well, which most apps skip.
const strict = { ...compiler, skipLibCheck: kind === 'next' };
const copy = `    <main>\n      <h1>${HEADING}</h1>\n      <p>A second line of copy.</p>\n    </main>\n`;

const APPS = {
  vite: {
    page: 'src/App.tsx',
    out: 'dist',
    files: {
      'package.json': { name: 'app', private: true, type: 'module', dependencies: react, devDependencies: { ...types, vite: `^${version}`, '@vitejs/plugin-react': `^${PLUGIN}` } },
      'tsconfig.json': { compilerOptions: strict, include: ['src', 'vite.config.ts'] },
      'index.html': '<!doctype html><html><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>\n',
      'vite.config.ts': "import react from '@vitejs/plugin-react';\nimport { defineConfig } from 'vite';\n\nexport default defineConfig({\n  plugins: [react()],\n});\n",
      'src/main.tsx': "import { createRoot } from 'react-dom/client';\nimport { App } from './App';\n\ncreateRoot(document.getElementById('root')!).render(<App />);\n",
      'src/App.tsx': `export function App() {\n  return (\n${copy}  );\n}\n`,
    },
    dev: (port) => ['node_modules/vite/bin/vite.js', '--port', String(port), '--strictPort'],
    build: ['node_modules/vite/bin/vite.js', 'build'],
  },
  next: {
    page: 'app/page.tsx',
    out: '.next',
    files: {
      'package.json': { name: 'app', private: true, dependencies: { ...react, next: `^${version}` }, devDependencies: types },
      'tsconfig.json': { compilerOptions: strict, include: ['app', 'next.config.ts'] },
      'next.config.ts': "import type { NextConfig } from 'next';\n\nconst nextConfig: NextConfig = {};\n\nexport default nextConfig;\n",
      'app/layout.tsx': "import type { ReactNode } from 'react';\n\nexport default function RootLayout({ children }: { children: ReactNode }) {\n  return (\n    <html lang=\"en\">\n      <body>{children}</body>\n    </html>\n  );\n}\n",
      'app/page.tsx': `export default function Page() {\n  return (\n${copy}  );\n}\n`,
    },
    dev: (port) => ['node_modules/next/dist/bin/next', 'dev', '--port', String(port), ...flags],
    build: ['node_modules/next/dist/bin/next', 'build', ...(Number(version) > 15 ? flags : [])],
  },
};

const app = APPS[kind];
if (framework === 'next@14') {
  // It knows no config in TypeScript.
  delete app.files['next.config.ts'];
  app.files['next.config.js'] = "/** @type {import('next').NextConfig} */\nconst nextConfig = {};\n\nmodule.exports = nextConfig;\n";
}
// The name in full: on Windows the temporary folder may be given by its short one, which Vite does not go by.
const root = realpathSync.native(mkdtempSync(join(tmpdir(), `lw-installed-${kind}${version}-`)));
const env = { ...process.env, NEXT_TELEMETRY_DISABLED: '1', LASTWORD_AGENT: 'off', TURBOPACK: undefined };
const say = (text) => console.log(`${framework}${flags.join('')}: ${text}`);

/** Runs a command in the app. What it printed is shown when it fails. */
const run = (command, ...args) => {
  try {
    // On Windows, npm and npx are scripts, which only a shell runs.
    return execFileSync(command, args, { cwd: root, env, encoding: 'utf8', stdio: 'pipe', shell: process.platform === 'win32' && command !== process.execPath });
  } catch (error) {
    throw new Error(`${command} ${args.join(' ')} failed:\n${error.stdout}${error.stderr}`);
  }
};

const freePort = () =>
  new Promise((done) => {
    const probe = createServer().listen(0, () => {
      const { port } = probe.address();
      probe.close(() => done(port));
    });
  });

let server;
let browser;
let printed = '';
const problems = [];
try {
  writeFiles(root, app.files);
  run('npm', 'install', '--no-audit', '--no-fund');
  run('npm', 'install', '-D', '--no-audit', '--no-fund', resolve(tarball));
  const has = JSON.parse(readFileSync(join(root, `node_modules/${kind}/package.json`), 'utf8')).version;
  assert.match(run('npx', '--no', 'the-last-word', 'setup'), /Added Last Word to/);
  assert.match(run('npx', '--no', 'lastword', 'setup'), /already has Last Word/);
  if (kind === 'vite') run('npx', '--no', 'tsc', '--noEmit');
  say(`installed and set up with ${kind} ${has}`);

  const port = await freePort();
  server = spawn(process.execPath, app.dev(port), { cwd: root, env, stdio: 'pipe' });
  for (const stream of [server.stdout, server.stderr]) stream.on('data', (chunk) => (printed += chunk));
  await until(async () => (await fetch(`http://localhost:${port}/`).catch(() => null))?.ok, 'the app to start', 60_000);

  browser = await chromium.launch({ channel: 'chromium' }).catch(() => chromium.launch({ channel: 'chrome' }));
  const page = await browser.newPage();
  page.on('pageerror', (error) => problems.push(String(error)));
  page.on('console', (message) => message.type() === 'error' && !/favicon|404/.test(message.text()) && problems.push(message.text()));
  await page.addInitScript(() => {
    localStorage.setItem('lastword:driven', '1');
    localStorage.setItem('lastword:open', '1');
  });
  await page.goto(`http://localhost:${port}/`);
  await page.locator('last-word-root .rail').waitFor({ timeout: 30_000 });
  await page.keyboard.press('Alt+KeyE');
  await retype(page, page.locator('main h1'), BETTER);
  await page.keyboard.press('ControlOrMeta+Enter');
  await until(() => readFileSync(join(root, app.page), 'utf8').includes(`<h1>${BETTER}</h1>`), 'the words to be in the file', 20_000);
  const hub = readHubFile(root);
  const state = () => fetch(`${hubUrl(hub)}/api/state`, { headers: { 'x-lastword-token': hub.token } }).then((response) => response.json());
  await until(async () => (await state()).edits.some((edit) => edit.confirmedBy === 'page'), 'the page to have the new code', 30_000);
  assert.equal(await page.locator('main h1').textContent(), BETTER);
  assert.deepEqual(problems, []);
  say('retyped a heading: it is in the file, and on the page');

  await browser.close();
  server.kill();
  await new Promise((done) => server.once('exit', done));
  rmSync(join(root, app.out), { recursive: true, force: true });
  run(process.execPath, ...app.build);
  const built = readdirSync(join(root, app.out), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name)).filter((path) => !path.includes(join('.next', 'cache')));
  const text = new Map(built.map((path) => [path, readFileSync(path, 'utf8').replaceAll(root, '')]));
  assert.ok([...text.values()].some((code) => code.includes(BETTER)), 'the build holds the page');
  assert.deepEqual([...text].filter(([, code]) => /last-?word|data-lw|__lw/i.test(code)).map(([path]) => path), []);
  say('built: nothing of Last Word is in it');
} catch (error) {
  say(`FAILED\n${error.stack}\n--- the page said:\n${problems.join('\n')}\n--- the dev server said:\n${printed.slice(-3000)}`);
  process.exitCode = 1;
} finally {
  await browser?.close();
  if (server?.exitCode === null) server.kill();
  if (!process.env.KEEP_APP) {
    // The hub goes a moment after its dev server.
    const hub = existsSync(join(root, '.lastword/hub.json')) ? readHubFile(root) : null;
    try {
      if (hub) process.kill(hub.pid);
    } catch {
      // Gone already.
    }
    try {
      rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch (error) {
      say(`left ${root} behind: ${error.code}`);
    }
  } else say(root);
}
