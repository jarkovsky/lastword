import assert from 'node:assert/strict';
import fs, { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Turn } from '../dist/hub/record.js';
import { startHub } from '../dist/hub/server.js';

/** What the unit tests share: small projects on disk, the stamps a page would send for them, and a way to talk to a hub. */

const folders = [];
// Each test file is a process of its own, so this is when the file ends.
process.on('exit', () => folders.forEach((path) => rmSync(path, { recursive: true, force: true, maxRetries: 5 })));

/** A new empty folder that is gone when the test file ends, by its real path: macOS reaches the temporary one through a link. */
export function folder(prefix) {
  const path = realpathSync(mkdtempSync(join(tmpdir(), `lw-${prefix}-`)));
  folders.push(path);
  return path;
}

/** What a dev server makes in a demo's folder, which a copy starts without. */
const MADE = new Set(['.lastword', '.next', '.vite', '.vite-temp', 'next-env.d.ts']);

/**
 * A copy of the demo in `examples/<name>`, in a git-ignored folder of the workspace, gone when the test file ends. It is
 * as deep in the workspace as the demo is, so the relative links in its `node_modules` lead where the demo's do.
 */
export function demoCopy(name) {
  const workspace = fileURLToPath(new URL('../../../', import.meta.url));
  const copies = join(workspace, '.demos');
  mkdirSync(copies, { recursive: true });
  const root = mkdtempSync(join(copies, `${name}-`));
  folders.push(root);
  cpSync(join(workspace, 'examples', name), root, { recursive: true, verbatimSymlinks: true, filter: (path) => !MADE.has(basename(path)) });
  return root;
}

/** Writes files by their path in `root`, making the folders they need. A value that is not a string is written as JSON. */
export function writeFiles(root, files) {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), typeof content === 'string' ? content : JSON.stringify(content));
  }
  return root;
}

/** What a package manager does for a package of a monorepo: a link in node_modules, not a copy. */
export function linkPackage(root, name, folder) {
  mkdirSync(dirname(join(root, 'node_modules', name)), { recursive: true });
  symlinkSync(join(root, folder), join(root, 'node_modules', name));
}

/** The stamp a page sends for the `nth` element that opens with `opening` in `code`: where its `<` is. */
export function stampOf(code, file, opening, nth = 0) {
  let at = -1;
  for (let i = 0; i <= nth; i++) at = code.indexOf(opening, at + 1);
  assert.notEqual(at, -1, `${opening} is in ${file}`);
  const lines = code.slice(0, at).split('\n');
  return `${file}:${lines.length}:${lines[lines.length - 1].length + 1}`;
}

/** Asks a hub what a page or an agent would, with its token, and reads the answer as JSON. */
export function talkTo(hub) {
  return (method, path, body) =>
    fetch(`http://127.0.0.1:${hub.port}${path}`, {
      method,
      headers: { 'x-lastword-token': hub.token, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }).then((response) => response.json());
}

/**
 * Asks a hub as the browser of a page from `origin` does: a browser says in a header which site a page is from, and
 * `fetch` in Node says nothing of the kind. The token goes with it, but not with `OPTIONS`, the question a browser asks
 * before it sends one. Gives the status, the site the hub lets read the answer, and the answer.
 */
export function pageFrom(hub) {
  return (origin, { method = 'GET', path = '/api/state', token = hub.token } = {}) =>
    new Promise((resolve, reject) => {
      const asks = method === 'OPTIONS' ? { 'access-control-request-method': 'POST', 'access-control-request-headers': 'x-lastword-token' } : { 'x-lastword-token': token };
      const headers = { ...(origin === undefined ? {} : { origin }), ...asks };
      const asked = request({ host: '127.0.0.1', port: hub.port, path, method, headers }, (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => (body += chunk));
        response.on('end', () => resolve({ status: response.statusCode, allowed: response.headers['access-control-allow-origin'], body }));
      });
      asked.on('error', reject);
      asked.end();
    });
}

export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Asks `check` again and again until it gives something, and gives that; fails the test when `ms` go by first. */
export async function until(check, what, ms = 15_000) {
  for (const end = Date.now() + ms; Date.now() < end; await pause(40)) {
    const found = await check();
    if (found) return found;
  }
  assert.fail(`timed out waiting for ${what}`);
}

/**
 * Runs `work` as a program that is killed at its `nth` change to the disk: neither that one nor any after it is made.
 * With `links` false the disk is one that cannot give a file a second name. Says whether it got that far.
 */
export function killedAt(nth, work, { links = true } = {}) {
  const real = Object.fromEntries(['writeFileSync', 'renameSync', 'linkSync', 'unlinkSync', 'mkdirSync', 'rmdirSync', 'rmSync', 'copyFileSync'].map((name) => [name, fs[name]]));
  let made = 0;
  for (const [name, change] of Object.entries(real)) {
    fs[name] = (...given) => {
      if (name === 'linkSync' && !links) throw Object.assign(new Error('no links here'), { code: 'ENOTSUP' });
      if (++made >= nth) throw new Error('killed');
      return change(...given);
    };
  }
  syncBuiltinESMExports();
  try {
    work();
  } catch {
    // Killed.
  } finally {
    Object.assign(fs, real);
    syncBuiltinESMExports();
  }
  return made >= nth;
}

/** The script that stands in for Claude Code. It logs each run, and does what the plan it is given says. */
export const CLAUDE = fileURLToPath(new URL('./fixtures/fake-claude.mjs', import.meta.url));

/**
 * A hub that runs the stand-in for Claude Code on the project in `root`, and what a test asks of both. It can be
 * closed and started again, on the same project. One at a time in a test file: the stand-in reads one plan.
 */
export async function agentHub(root, options = {}) {
  const log = join(root, '.lastword', 'runs.jsonl');
  const planFile = join(root, '.lastword', 'plan.json');
  mkdirSync(dirname(log), { recursive: true });

  const agent = {
    hub: null,
    start: async (others = {}) => {
      Object.assign(process.env, { FAKE_CLAUDE_LOG: log, FAKE_CLAUDE_PLAN: planFile });
      agent.hub = await startHub(root, { agent: { command: CLAUDE }, ...options, ...others });
      if (agent.hub.runner) await until(async () => (await agent.state()).agent.own?.available, 'the stand-in to be found');
    },
    close: () => agent.hub.close(),
    restart: async (others) => {
      await agent.close();
      await agent.start(others);
    },
    call: (method, path, body) => talkTo(agent.hub)(method, path, body),
    state: () => agent.call('GET', '/api/state'),
    editOf: async (id) => (await agent.state()).edits.find((edit) => edit.id === id),
    /** What the page's activity says, a line each. */
    activity: async () => (await agent.state()).activity.map((line) => `${line.kind}: ${line.text}`),
    /** Says what the stand-in does from its next run on: see the head of `fixtures/fake-claude.mjs`. */
    plan: (value) => writeFileSync(planFile, JSON.stringify(value)),
    /** The runs of the stand-in, oldest first. */
    runs: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []),
    /** Waits until no run is going and an edit is done, or is as `check` says, and gives the edit. */
    settled: (id, check = ({ status }) => ['landed', 'failed'].includes(status)) =>
      until(async () => {
        const edit = await agent.editOf(id);
        return edit && check(edit) && !(await agent.state()).agent.own.running && edit;
      }, `${id} to be done`),
    /** Has the run that is going stopped, and waits until it is. */
    stop: async () => {
      await agent.call('POST', '/api/agent/stop', {});
      await until(async () => !(await agent.state()).agent.own.running, 'the run to stop');
    },
  };
  await agent.start();
  return agent;
}

/** What is kept of a run of the agent: `calls` are all it made since `census`, and `after` is one more for a run that was cut off. */
export function recordTurn(census, calls, root, after) {
  const turn = new Turn(census, root);
  turn.calls.push(...calls);
  return turn.end(after);
}

/** The work a run was handed: the JSON at the end of its prompt. */
export const workOf = (run) => JSON.parse(run.prompt.slice(run.prompt.lastIndexOf('\n{\n') + 1));

/**
 * Opens a page's stream of a hub's state, as an open tab does: with a ticket it asks for with the token in a header,
 * since the stream's address never holds the token. `query` names the tab and the page. Gives what closes it.
 */
export async function openStream(hub, query = '') {
  const { ticket } = await talkTo(hub)('POST', '/api/ticket');
  const stop = new AbortController();
  const response = await fetch(`http://127.0.0.1:${hub.port}/api/events?ticket=${ticket}${query ? `&${query}` : ''}`, { signal: stop.signal });
  assert.equal(response.status, 200);
  void response.body.pipeTo(new WritableStream()).catch(() => undefined);
  return stop;
}

/** A small JPEG image, and the same as a page sends it with a clip: as a `data:` URL. */
export const FRAME = readFileSync(new URL('./fixtures/frame.jpg', import.meta.url));
export const PICTURE = `data:image/jpeg;base64,${FRAME.toString('base64')}`;

/**
 * The start of a WebM video as a browser's recorder writes it: an EBML header that names its kind, and a segment of
 * unknown length, then bytes. The hub reads no further than that, so this stands in for a film. `size` is its length.
 */
export const filmOf = (size = 2048) => {
  const head = Buffer.from([
    0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0x01, 0x42, 0xf2, 0x81, 0x04, 0x42, 0xf3, 0x81, 0x08,
    0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d, 0x42, 0x87, 0x81, 0x04, 0x42, 0x85, 0x81, 0x02,
    0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
  ]);
  return Buffer.concat([head, Buffer.alloc(Math.max(0, size - head.length), 0x2a)]);
};
export const FILM = `data:video/webm;base64,${filmOf().toString('base64')}`;

/** A clip as a page sends it: so many pictures, a second and a half apart. */
export const clipOf = (count = 2) => ({
  frames: Array.from({ length: count }, (_, index) => ({ at: index * 1.5, data: PICTURE })),
  seconds: (count - 1) * 1.5 + 0.2,
});

/** A component that shows the rows a page hands it, each with a label only a screen reader hears. */
export const BEFORE_AFTER = [
  'export function BeforeAfter({ rows, afterLabel }) {',
  '  return rows.map((row) => (',
  '    <p key={row.after}>',
  '      <span>',
  '        <span className="sr-only">{afterLabel}: </span>',
  '        {row.after}',
  '      </span>',
  '    </p>',
  '  ));',
  '}',
  '',
].join('\n');
