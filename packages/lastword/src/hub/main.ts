import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { type HubInfo, dependOn, findHub, hubFile } from './ensure.js';
import { startHub } from './server.js';

/**
 * Entry point of the hub process: `node main.js --root <project> [--parent <pid>]`.
 * Prints one line of JSON describing the hub, then serves until its parents are gone.
 */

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

async function main(): Promise<void> {
  mkdirSync(dirname(hubFile(root)), { recursive: true });

  // Two dev processes can ask for a hub at the same moment. The second one joins the first.
  const running = await findHub(root);
  if (running && (!firstParent || (await dependOn(running, firstParent)))) {
    process.stdout.write(`${JSON.stringify(running)}\n`);
    return;
  }

  // The hub comes back on the port and with the token it had before, when it can:
  // an open page, and a build cache that holds the loader, then still point at it.
  let previous: Partial<HubInfo> = {};
  try {
    previous = JSON.parse(readFileSync(hubFile(root), 'utf8')) as Partial<HubInfo>;
  } catch {
    // First start in this project.
  }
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
