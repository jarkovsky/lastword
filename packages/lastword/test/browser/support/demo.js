import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { hubUrl, readHubFile } from '../../../dist/hub/ensure.js';
import { demoCopy, until } from '../../support.js';
import { switchOn } from './input.js';

/**
 * A demo app in a real browser, for a test file. Everything goes through a real mouse and keyboard: an event made by
 * a script skips what a browser does on its own, such as the `mousedown` that never follows a cancelled `pointerdown`.
 *
 * It needs a Chromium: the one Playwright installs, or an installed Chrome. Without either, the tests are skipped, or
 * fail when `LASTWORD_REQUIRE_BROWSER` is 1, as on a machine that is there to run them.
 */

const fixtures = fileURLToPath(new URL('../../fixtures/', import.meta.url));

/** What Node runs, in a demo's folder, to start its dev server on a port. */
const COMMANDS = {
  'vite-demo': (port) => [join(fixtures, 'vite-dev.mjs'), String(port)],
  'next-demo': (port, env) => ['node_modules/next/dist/bin/next', 'dev', '--port', String(port), ...(env.LASTWORD_TEST_BUNDLER === 'webpack' ? ['--webpack'] : [])],
};

/** Long enough for the longest test and for Next.js to start. What a test waits for has limits of its own. */
const TIMEOUT = 200_000;

/**
 * A browser that a program drives shows its question about recording the tab, for a clip, to nobody: this
 * one says yes by itself. Its counterpart that says no, `--auto-reject-this-tab-capture`, does not answer
 * reliably, so a test of a refusal stands in for the browser's answer.
 */
const CAPTURE = '--auto-accept-this-tab-capture';

/** A browser to drive, started with `more` arguments of its own, or null when there is none. */
export async function launch(more = []) {
  let chromium;
  try {
    ({ chromium } = await import('playwright-core'));
  } catch {
    return null;
  }
  // Named, since without a channel Playwright takes its headless shell where there is one, which cannot record a tab.
  for (const options of [{ channel: 'chromium' }, { channel: 'chrome' }]) {
    try {
      return await chromium.launch({ ...options, args: [CAPTURE, ...more] });
    } catch {
      // Try the next browser.
    }
  }
  return null;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

/** The files of a demo by their path in it, without what is installed. */
const filesIn = (root) =>
  Object.fromEntries(
    readdirSync(root, { recursive: true, withFileTypes: true })
      .map((entry) => ({ entry, path: join(entry.parentPath, entry.name) }))
      .filter(({ entry, path }) => entry.isFile() && !path.includes('node_modules'))
      .map(({ path }) => [path.slice(root.length + 1), readFileSync(path, 'utf8')]),
  );

/**
 * The Vite demo, started by the first test of the file that calls this and stopped when the file ends. `env` is added to the dev
 * server's environment: `LASTWORD_DIRECT: 'off'` leaves every change to the stand-in for Claude Code.
 * `LASTWORD_TEST_WATCH: 'off'` turns the dev server's watcher off, and `LASTWORD_TEST_BUNDLER: 'webpack'` runs Next.js with webpack.
 */
export const viteDemo = (env) => new Demo('vite-demo', env);
/** The Next.js demo, in the same way: a page the server renders, made of server components. */
export const nextDemo = (env) => new Demo('next-demo', env);

/** A copy of one of the demo apps, run with stand-ins for Claude Code and the code editor. */
class Demo {
  url = '';
  #name;
  /** What a test file adds to the environment. */
  #added;
  /** The start of the demo, once a test has asked for it. A run whose name filter leaves out every test here starts nothing. */
  #started = null;
  /** Why the tests cannot run, if they cannot. */
  #skip = '';
  #browser = null;
  #server = null;
  /** The environment the dev server was started with, which a hub started again by a test gets too. */
  #env = {};

  constructor(name, env = {}) {
    this.#name = name;
    this.#added = env;
    after(() => this.#stop());
  }

  #start = async () => {
    this.#browser = await launch();
    if (!this.#browser) {
      this.#skip = 'No Chromium to drive: install Chrome, or run `pnpm --filter the-last-word exec playwright-core install --no-shell chromium`';
      if (process.env.LASTWORD_REQUIRE_BROWSER === '1') throw new Error(this.#skip);
      return;
    }
    this.root = demoCopy(this.#name);
    // With its watcher off, Next.js looks at the files once an hour: it knows of a write only what it is told.
    if (this.#name === 'next-demo' && this.#added.LASTWORD_TEST_WATCH === 'off') {
      const config = join(this.root, 'next.config.ts');
      writeFileSync(config, readFileSync(config, 'utf8').replace('const config: NextConfig = {', 'const config: NextConfig = {\n  watchOptions: { pollIntervalMs: 3_600_000 },'));
      assert.match(readFileSync(config, 'utf8'), /pollIntervalMs/);
    }
    /** The demo's files as they were. Every test puts them back. */
    this.original = filesIn(this.root);
    // Where the stand-ins write down what they were asked. The hub makes `.lastword` for its own files as well.
    this.notes = join(this.root, '.lastword', 'stand-ins');
    mkdirSync(this.notes, { recursive: true });
    this.plan({ mode: 'apply' });
    const port = await freePort();
    this.url = `http://localhost:${port}/`;
    this.#env = {
      ...process.env,
      // The hub is started by the dev server and gets these with it.
      LASTWORD_CLAUDE: join(fixtures, 'fake-claude.mjs'),
      LASTWORD_EDITOR: join(fixtures, 'fake-editor.mjs'),
      LASTWORD_AGENT: '',
      LASTWORD_MODEL: '',
      LASTWORD_EFFORT: '',
      LASTWORD_DIRECT: '',
      ...this.#added,
      FAKE_CLAUDE_LOG: join(this.notes, 'claude.jsonl'),
      FAKE_CLAUDE_PLAN: join(this.notes, 'plan.json'),
      FAKE_EDITOR_LOG: join(this.notes, 'editor.jsonl'),
    };
    this.#server = spawn(process.execPath, COMMANDS[this.#name](port, this.#env), { cwd: this.root, stdio: 'ignore', env: this.#env });
    await until(async () => (await fetch(this.url).catch(() => null))?.ok, 'the demo to start', 90_000);
  };

  /** Stops the browser, the dev server and its hub. */
  #stop = async () => {
    await this.#started?.catch(() => {});
    await this.#browser?.close();
    if (this.#server?.exitCode === null) {
      const gone = new Promise((resolve) => this.#server.once('exit', resolve));
      this.#server.kill();
      await gone;
    }
    if (this.root && readHubFile(this.root)) await this.stopHub();
  };

  /**
   * A test that begins on a page of the demo, opened as `open` says, and leaves nothing to the next one. With
   * `opens: false` it opens its page itself, once it has written what the page is to show.
   */
  test = (name, ...more) => {
    const act = more.pop();
    const { opens = true, ...how } = more.pop() ?? {};
    test(name, { timeout: TIMEOUT }, async (t) => {
      await (this.#started ??= this.#start());
      if (this.#skip) return t.skip(this.#skip);
      this.plan({ mode: 'apply' });
      try {
        await act(opens ? await this.open(how) : null, t);
      } finally {
        await this.#tidy();
      }
    });
  };

  /**
   * Puts back what a test left behind: its edits, and then the demo's source. In that order: a version
   * being tried is the hub's to take out, and it does so only from the code it put in.
   */
  #tidy = async () => {
    const pages = this.#browser.contexts().flatMap((context) => context.pages());
    for (const page of pages) await page.unrouteAll({ behavior: 'ignoreErrors' });
    try {
      await this.api('/api/agent/stop', { method: 'POST', body: '{}' });
      await until(async () => !(await this.api('/api/state')).agent.own?.running, 'the agent to finish');
      await this.discardEdits();
    } finally {
      this.restore();
      for (const context of this.#browser.contexts()) await context.close();
    }
  };

  /**
   * A page of the demo, with the editor in sight and in `mode`, which "off" leaves out.
   * `hidden` leaves the editor as a person first meets it: only its button is there, and no mode is on.
   * `asked: false` leaves out what a driven browser has to say to get the editor, so the page comes as it
   * does to an end-to-end test of the app itself: without it.
   */
  open = async ({ path = '', mode = 'edit', hidden = false, asked = true } = {}) => {
    const context = await this.#browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    if (!asked) {
      await page.goto(this.url + path);
      await page.waitForFunction(() => window.__lastWordLoaded);
      return page;
    }
    // The editor stays out of a browser that a program drives, such as this one, unless it asks.
    await page.addInitScript(() => localStorage.setItem('lastword:driven', '1'));
    // The editor remembers whether it was in sight. Most tests start with it there.
    if (!hidden) await page.addInitScript(() => localStorage.getItem('lastword:open') ?? localStorage.setItem('lastword:open', '1'));
    await page.goto(this.url + path);
    await page.locator(`last-word-root ${hidden ? '.launcher' : '.rail'}`).waitFor();
    if (mode !== 'off' && !hidden) await switchOn(page, mode);
    return page;
  };

  /** Puts back the demo's files, where they differ from how they were. */
  restore = () => {
    for (const [file, content] of Object.entries(this.original)) {
      if (readFileSync(join(this.root, file), 'utf8') !== content) writeFileSync(join(this.root, file), content);
    }
  };

  /** A file of the demo as it is now. */
  read = (file) => readFileSync(join(this.root, file), 'utf8');

  write = (file, content) => writeFileSync(join(this.root, file), content);

  /** Where a piece of a demo's file starts as it is now, written as the stamps write it: the file, then line and column from 1. */
  placeOf = (file, piece) => {
    const lines = this.read(file).split('\n');
    const line = lines.findIndex((text) => text.includes(piece));
    assert.notEqual(line, -1, `${piece} is in ${file}`);
    return `${file}:${line + 1}:${lines[line].indexOf(piece) + 1}`;
  };

  /**
   * Stops the demo's hub while its dev server runs on: with SIGTERM, as when the dev server goes down and the hub
   * has time to tidy up, or with SIGKILL, which gives it none.
   */
  stopHub = async (signal = 'SIGTERM') => {
    const { pid } = readHubFile(this.root);
    const gone = (sent) => {
      try {
        process.kill(pid, sent);
        return false;
      } catch {
        return true;
      }
    };
    if (!gone(signal)) await until(() => gone(0), 'the hub to stop');
  };

  /** Starts the hub again for the running dev server, as the dev server would: on the port and with the token it had. */
  startHub = async () => {
    const main = fileURLToPath(new URL('../../../dist/hub/main.js', import.meta.url));
    const args = [main, '--root', this.root, '--parent', String(this.#server.pid)];
    if (/^off$/i.test(this.#env.LASTWORD_DIRECT ?? '')) args.push('--direct', 'off');
    const child = spawn(process.execPath, args, { cwd: this.root, env: this.#env, stdio: ['ignore', 'pipe', 'ignore'] });
    await new Promise((resolve, reject) => {
      let output = '';
      child.once('exit', (code) => reject(new Error(`the hub did not start (exit code ${code})`)));
      child.stdout.on('data', (chunk) => {
        output += chunk;
        if (!output.includes('\n')) return;
        child.removeAllListeners('exit');
        child.stdout.destroy();
        child.unref();
        resolve();
      });
    });
  };

  /** Asks the demo's hub, as a page does: `path` with `init` for `fetch`. */
  api = async (path, init) => {
    const hub = readHubFile(this.root);
    const response = await fetch(hubUrl(hub) + path, { ...init, headers: { 'x-lastword-token': hub.token, 'content-type': 'application/json' } });
    return response.json();
  };

  /** The edits the hub has. */
  edits = async () => (await this.api('/api/state')).edits;

  /** Waits until `count` edits were made, and gives them. */
  recorded = (count = 1) =>
    until(async () => {
      const made = await this.edits();
      return made.length >= count ? made : null;
    }, `${count} edit(s) to be recorded`);

  /**
   * Takes away the edits, and the other wordings that were asked for. The hub keeps a note whose code may hold one of
   * its versions, so a version is taken out first, the way the person does it: by keeping the original.
   */
  discardEdits = async () => {
    for (const edit of await this.edits()) {
      if (edit.versions) await this.api('/api/versions/keep', { method: 'POST', body: JSON.stringify({ id: edit.id }) });
      await this.api(`/api/edits/${edit.id}`, { method: 'DELETE' });
    }
    // Other wordings that were asked for are kept by the hub like edits are.
    for (const request of (await this.api('/api/state')).variations) await this.api(`/api/variations/${request.id}`, { method: 'DELETE' });
  };

  /** Tells the stand-in for Claude Code how to behave from its next run on. */
  plan = (value) => writeFileSync(join(this.notes, 'plan.json'), JSON.stringify(value));

  /** What a stand-in wrote down: `claude.jsonl` or `editor.jsonl`. */
  lines = (name) => {
    const file = join(this.notes, name);
    return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
  };
}
