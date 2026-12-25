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
 * What the hub file of a project says, or null when there is none or it cannot be read.
 * The file stays when its hub stops, so what it names may be gone: ask `hubAnswers`.
 */
export function readHubFile(root: string): HubInfo | null {
  try {
    return JSON.parse(readFileSync(hubFile(root), 'utf8')) as HubInfo;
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

/** Reads the hub file of a project and returns its hub if that hub is alive. */
export async function findHub(root: string): Promise<HubInfo | null> {
  const info = readHubFile(root);
  return info && (await hubAnswers(info, root)) ? info : null;
}

/** Tells a hub that a process needs it. False when the hub would not take it on, which a hub on its way out does not. */
export async function dependOn(hub: Pick<HubInfo, 'port' | 'token'>, pid: number): Promise<boolean> {
  try {
    const response = await fetch(`${hubUrl(hub)}/api/parent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [TOKEN_HEADER]: hub.token },
      body: JSON.stringify({ pid }),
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
   * False keeps the dev server from running Claude Code by itself: what you send then waits
   * for an agent you connect. An object picks the model it asks for ("fable", "opus", "sonnet", "haiku"
   * or a full model name), how hard it thinks ("low", "medium", "high", "xhigh" or "max"), or the
   * command that starts it. The person can change the model and the effort in the page.
   */
  agent?: boolean | { model?: string; effort?: string; command?: string };
  /**
   * False keeps Last Word from writing to your source files by itself. Left on, a retyped text
   * whose place in the code is certain is written there at once, and only the rest goes to the agent.
   */
  direct?: boolean;
  /** The command that opens a file in your code editor, such as "cursor" or "code". Found by itself when left out. */
  editor?: string;
}

/** How an environment variable switches something off. */
const OFF = /^(off|false|0|no)$/i;

/** The arguments that carry those choices to the hub's process. The environment is for one run, so it wins over the config. */
export function hubArguments({ agent, direct, editor }: HubChoices = {}): string[] {
  const { env } = process;
  const chosen = typeof agent === 'object' ? agent : {};
  const values = {
    '--agent': agent === false || OFF.test(env.LASTWORD_AGENT ?? '') ? 'off' : '',
    '--model': env.LASTWORD_MODEL || chosen.model,
    '--effort': env.LASTWORD_EFFORT || chosen.effort,
    '--direct': direct === false || OFF.test(env.LASTWORD_DIRECT ?? '') ? 'off' : '',
    '--claude': env.LASTWORD_CLAUDE || chosen.command,
    '--editor': env.LASTWORD_EDITOR || editor,
  };
  return Object.entries(values).flatMap(([name, value]) => (value ? [name, value] : []));
}

/**
 * Returns the hub of a project, starting one when none is running.
 * The hub is a child process that stops by itself once the processes that asked for it are gone.
 */
export async function ensureHub(root: string, choices: HubChoices = {}): Promise<HubInfo> {
  // A hub stops once its dev servers are gone, and one that is asked while it is
  // stopping says no or does not answer. It is gone a moment later; then a new one starts.
  for (let attempt = 0; attempt < 30; attempt++) {
    const running = await findHub(root);
    if (!running) break;
    if (await dependOn(running, process.pid)) return running;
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
