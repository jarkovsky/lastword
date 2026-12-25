import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { type HubInfo, dependOn, findHub, hubFile, readHubFile } from './ensure.js';
import { startHub } from './server.js';

/**
 * Entry point of the hub process: `node main.js --root <project> [--parent <pid>]`.
 * Prints one line of JSON describing the hub, then serves until its parents are gone.
 */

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

/**
 * Waits until no other process is starting a hub for the project, and gives what ends this one's turn. Dev servers
 * that start at the same moment each ask for a hub: the first starts it, and the others then find it.
 */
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

async function main(): Promise<void> {
  mkdirSync(dirname(hubFile(root)), { recursive: true, mode: 0o700 });

  const endTurn = await takeTurn();
  const running = await findHub(root);
  if (running && (!firstParent || (await dependOn(running, firstParent)))) {
    endTurn();
    process.stdout.write(`${JSON.stringify(running)}\n`);
    return;
  }

  // The hub comes back on the port and with the token it had before, when it can:
  // an open page, and a build cache that holds the loader, then still point at it.
  const previous: Partial<HubInfo> = readHubFile(root) ?? {};
  let closing = false;
  // Dev servers register themselves so the hub outlives a restart of any one of them.
  // A hub that is on its way out takes on nobody: whoever asked starts another.
  const onParent = (pid: number): boolean => {
    if (closing) return false;
    parents.add(pid);
    return true;
  };
  // The hub runs Claude Code for what the person sends, unless the project said not to.
  const agent = argument('agent') === 'off' ? undefined : { model: argument('model'), effort: argument('effort'), command: argument('claude') };
  // A retyped text whose place in the code is certain is written there without the agent, unless the project said not to.
  const options = { onParent, token: previous.token, agent, editor: argument('editor'), direct: argument('direct') !== 'off' };
  const hub = await startHub(root, { ...options, port: previous.port }).catch(() => startHub(root, options));
  const info: HubInfo = { port: hub.port, token: hub.token, pid: process.pid, root };
  writeFileSync(hubFile(root), JSON.stringify(info, null, 2), { mode: 0o600 });
  endTurn();
  log(`started on port ${hub.port}`);

  const stop = async (reason: string): Promise<void> => {
    if (closing) return;
    closing = true;
    log(`stopping: ${reason}`);
    // The hub file stays: it is how the next start finds the same port and token.
    // Nothing takes it for a running hub, because every reader asks the hub itself first.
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

  process.stdout.write(`${JSON.stringify(info)}\n`);
  // Keep serving. The interval above is unref'd, so the server holds the process open.
}

main().catch((error: unknown) => {
  log(`failed: ${String(error)}`);
  process.stderr.write(`lastword hub: ${String(error)}\n`);
  process.exit(1);
});
