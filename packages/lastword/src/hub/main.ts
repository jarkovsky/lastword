import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { type HubInfo, dependOn, findHub, hubFile } from './ensure.js';
import { startHub } from './server.js';

// The hub's process: `node main.js --root <project> [--parent <pid>]`. It prints one line of JSON that says how to
// reach the hub, and serves until its parents are gone.

/** How long a hub may take to start before another process stops waiting for it. */
const TURN_MS = 10_000;

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

const root = resolve(argument('root') ?? process.cwd());
const parents = new Set<number>();
const firstParent = Number(argument('parent'));
if (firstParent) parents.add(firstParent);
/** The hosts that the dev server which starts this hub has its app opened under. */
const origins = argument('origins')?.split(',') ?? [];

function log(message: string): void {
  try {
    appendFileSync(resolve(root, '.lastword', 'hub.log'), `${new Date().toISOString()} ${message}\n`);
  } catch {
    // Logging is best effort.
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Waits for its turn to start a hub, and gives what ends it: of dev servers that start together, one starts the hub. */
async function takeTurn(): Promise<() => void> {
  const lock = resolve(root, '.lastword', 'starting');
  for (const end = Date.now() + TURN_MS; ; await new Promise((done) => setTimeout(done, 50))) {
    try {
      writeFileSync(lock, String(process.pid), { flag: 'wx' });
      return () => rmSync(lock, { force: true });
    } catch (error) {
      // Where nothing can be written there are no turns to take.
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return () => undefined;
    }
    try {
      if (!alive(Number(readFileSync(lock, 'utf8'))) || Date.now() > end) rmSync(lock, { force: true });
    } catch {
      // Its turn ended just now.
    }
  }
}

/**
 * The token and the port of the hub file, each only when it is one a hub would have written. The file is read as it
 * lies there: an empty token would be held by a request that sends none, and a port may be one another program has.
 */
function wellFormed(): { token?: string; port?: number } {
  let file: unknown;
  try {
    file = JSON.parse(readFileSync(hubFile(root), 'utf8'));
  } catch {
    // No hub has run here, or what it left does not read.
  }
  const { token, port } = (file ?? {}) as Record<string, unknown>;
  return {
    ...(typeof token === 'string' && /^[0-9a-f]{48}$/.test(token) ? { token } : {}),
    ...(typeof port === 'number' && Number.isInteger(port) && port >= 1024 && port <= 65535 ? { port } : {}),
  };
}

async function main(): Promise<void> {
  mkdirSync(dirname(hubFile(root)), { recursive: true, mode: 0o700 });

  const endTurn = await takeTurn();
  const running = await findHub(root);
  if (running && (!firstParent || (await dependOn(running, firstParent, origins)))) {
    endTurn();
    process.stdout.write(`${JSON.stringify(running)}\n`);
    return;
  }

  // It comes back on the port and with the token it had, when it can, so that an open page finds it again.
  const previous = wellFormed();
  let closing = false;
  const onParent = (pid: number): boolean => {
    if (closing) return false;
    parents.add(pid);
    return true;
  };
  const agent = argument('agent') === 'off' ? undefined : { model: argument('model'), effort: argument('effort'), command: argument('claude') };
  const options = { onParent, token: previous.token, agent, editor: argument('editor'), direct: argument('direct') !== 'off', origins };
  const hub = await startHub(root, { ...options, port: previous.port }).catch(() => startHub(root, options));
  const info: HubInfo = { port: hub.port, token: hub.token, pid: process.pid, root };
  writeFileSync(hubFile(root), JSON.stringify(info, null, 2), { mode: 0o600 });
  endTurn();
  log(`started on port ${hub.port}`);

  const stop = async (reason: string): Promise<void> => {
    if (closing) return;
    closing = true;
    log(`stopping: ${reason}`);
    await hub.close();
    process.exit(0);
  };

  process.on('SIGTERM', () => void stop('SIGTERM'));
  process.on('SIGINT', () => void stop('SIGINT'));

  if (parents.size) {
    setInterval(() => {
      for (const pid of parents) if (!alive(pid)) parents.delete(pid);
      if (parents.size === 0) void stop('no dev server left');
    }, 1500).unref();
  }

  // A dev server that fell over while it started is not there to read it.
  process.stdout.on('error', () => undefined);
  process.stdout.write(`${JSON.stringify(info)}\n`);
}

main().catch((error: unknown) => {
  log(`failed: ${String(error)}`);
  process.stderr.write(`lastword hub: ${String(error)}\n`);
  process.exit(1);
});
