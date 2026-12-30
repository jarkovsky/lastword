import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOKEN_HEADER } from '../shared/protocol.js';
import { projectId } from './id.js';

/** How to reach a running hub. Written to `.lastword/hub.json` in the project. */
export interface HubInfo {
  port: number;
  token: string;
  pid: number;
  root: string;
}

export function hubFile(root: string): string {
  return join(root, '.lastword', 'hub.json');
}

export function hubUrl(info: Pick<HubInfo, 'port'>): string {
  return `http://127.0.0.1:${info.port}`;
}

/**
 * What a project's hub file says. The file stays when its hub stops, so ask `hubAnswers` whether it is there. Its port
 * goes into an address and its token into a header, so a file where they are anything else says nothing.
 */
export function readHubFile(root: string): HubInfo | null {
  try {
    const info = JSON.parse(readFileSync(hubFile(root), 'utf8')) as HubInfo;
    return Number.isInteger(info.port) && info.port > 0 && info.port < 65536 && typeof info.token === 'string' ? info : null;
  } catch {
    return null;
  }
}

/** Whether a hub is listening where the hub file says, and is the hub of that project folder. */
export async function hubAnswers(info: Pick<HubInfo, 'port'>, root: string): Promise<boolean> {
  try {
    const response = await fetch(`${hubUrl(info)}/health`, { signal: AbortSignal.timeout(800) });
    const body = (await response.json()) as { id?: string };
    return body.id === projectId(root);
  } catch {
    return false;
  }
}

/** The hub of a project, if it is running. */
export async function findHub(root: string): Promise<HubInfo | null> {
  const info = readHubFile(root);
  return info && (await hubAnswers(info, root)) ? info : null;
}

/** Tells a hub that a process needs it, and the hosts that its app is opened under. A hub on its way out says no. */
export async function dependOn(hub: Pick<HubInfo, 'port' | 'token'>, pid: number, origins: string[] = []): Promise<boolean> {
  try {
    const response = await fetch(`${hubUrl(hub)}/api/parent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [TOKEN_HEADER]: hub.token },
      body: JSON.stringify({ pid, origins }),
      signal: AbortSignal.timeout(800),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/** What a project can set about the hub, through the options of the plugin or the environment. */
export interface HubChoices {
  /**
   * False keeps the dev server from running Claude Code: what you send waits for an agent you connect. An object picks
   * its model ("opus", or a full name), its effort ("low", "medium", "high", "xhigh" or "max") and its command.
   */
  agent?: boolean | { model?: string; effort?: string; command?: string };
  /** False keeps Last Word from writing to your source files by itself: every change then goes to an agent. */
  direct?: boolean;
  /** The command that opens a file in your code editor, such as "cursor" or "code". Found by itself when left out. */
  editor?: string;
  /**
   * The hosts your app is opened under, when it has a name of its own: "app.test", or "*.app.test" for that host and
   * every one below it. The editor is there only on a page that this machine serves: one opened as localhost or under
   * an address of this machine, or under a host that is named here or that your dev server's own config allows.
   */
  origins?: string[];
}

const OFF = /^(off|false|0|no)$/i;

/** The arguments that carry those choices to the hub's process. The environment is for one run, so it wins over the config. */
export function hubArguments({ agent, direct, editor, origins }: HubChoices = {}): string[] {
  const { env } = process;
  const chosen = typeof agent === 'object' ? agent : {};
  const values = {
    '--agent': agent === false || OFF.test(env.LASTWORD_AGENT ?? '') ? 'off' : '',
    '--model': env.LASTWORD_MODEL || chosen.model,
    '--effort': env.LASTWORD_EFFORT || chosen.effort,
    '--direct': direct === false || OFF.test(env.LASTWORD_DIRECT ?? '') ? 'off' : '',
    '--claude': env.LASTWORD_CLAUDE || chosen.command,
    '--editor': env.LASTWORD_EDITOR || editor,
    // The hub reads them one by one, and drops what is not the name of a host.
    '--origins': hostsOf(origins).join(','),
  };
  return Object.entries(values).flatMap(([name, value]) => (value ? [name, value] : []));
}

/** What a config gives as a list of hosts, whatever else it may hold: the hub decides which of them it takes. */
export function hostsOf(given: unknown): string[] {
  return Array.isArray(given) ? given.filter((host): host is string => typeof host === 'string' && !!host && !host.includes(',')) : [];
}

/** The hub of a project, started when none is running. It stops by itself once every process that asked for it is gone. */
export async function ensureHub(root: string, choices: HubChoices = {}): Promise<HubInfo> {
  // One that is stopping says no or does not answer, and is gone a moment later.
  for (let attempt = 0; attempt < 30; attempt++) {
    const running = await findHub(root);
    if (!running) break;
    if (await dependOn(running, process.pid, hostsOf(choices.origins))) return running;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  const main = fileURLToPath(new URL('./main.js', import.meta.url));
  const child = spawn(process.execPath, [main, '--root', root, '--parent', String(process.pid), ...hubArguments(choices)], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });

  return new Promise<HubInfo>((resolve, reject) => {
    let output = '';
    const fail = (reason: string): void => reject(new Error(`lastword: the hub did not start (${reason}).`));
    child.once('error', (error) => fail(error.message));
    child.once('exit', (code) => fail(`exit code ${code}`));
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8');
      const newline = output.indexOf('\n');
      if (newline === -1) return;
      try {
        const info = JSON.parse(output.slice(0, newline)) as HubInfo;
        child.removeAllListeners('exit');
        child.stdout.destroy();
        child.unref();
        resolve(info);
      } catch {
        fail('unreadable start message');
      }
    });
  });
}
