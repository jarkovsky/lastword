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

/** What a project's hub file says. The file stays when its hub stops, so ask `hubAnswers` whether it is there. */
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

/** The hub of a project, if it is running. */
export async function findHub(root: string): Promise<HubInfo | null> {
  const info = readHubFile(root);
  return info && (await hubAnswers(info, root)) ? info : null;
}

/** Tells a hub that a process needs it. A hub on its way out says no. */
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
   * False keeps the dev server from running Claude Code: what you send waits for an agent you connect. An object picks
   * its model ("opus", or a full name), its effort ("low", "medium", "high", "xhigh" or "max") and its command.
   */
  agent?: boolean | { model?: string; effort?: string; command?: string };
  /** False keeps Last Word from writing to your source files by itself: every change then goes to an agent. */
  direct?: boolean;
  /** The command that opens a file in your code editor, such as "cursor" or "code". Found by itself when left out. */
  editor?: string;
}

const OFF = /^(off|false|0|no)$/i;

/** The arguments that carry those choices to the hub's process. */
export function hubArguments(choices: HubChoices = {}): string[] {
  const args: string[] = [];
  const agent = choices.agent;
  const off = agent === false || OFF.test(process.env.LASTWORD_AGENT ?? '');
  if (off) args.push('--agent', 'off');
  const model = (typeof agent === 'object' ? agent.model : undefined) ?? process.env.LASTWORD_MODEL;
  if (model) args.push('--model', model);
  const effort = (typeof agent === 'object' ? agent.effort : undefined) ?? process.env.LASTWORD_EFFORT;
  if (effort) args.push('--effort', effort);
  if (choices.direct === false || OFF.test(process.env.LASTWORD_DIRECT ?? '')) args.push('--direct', 'off');
  const command = typeof agent === 'object' ? agent.command : undefined;
  if (command) args.push('--claude', command);
  if (choices.editor) args.push('--editor', choices.editor);
  return args;
}

/** The hub of a project, started when none is running. It stops by itself once every process that asked for it is gone. */
export async function ensureHub(root: string, choices: HubChoices = {}): Promise<HubInfo> {
  // One that is stopping says no or does not answer, and is gone a moment later.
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
