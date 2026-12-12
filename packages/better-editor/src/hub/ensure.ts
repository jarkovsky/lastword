import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { projectId } from './server.js';

/** How to reach a running hub. Written to `.better-editor/hub.json` in the project. */
export interface HubInfo {
  port: number;
  token: string;
  pid: number;
  root: string;
}

export function hubFile(root: string): string {
  return join(root, '.better-editor', 'hub.json');
}

export function hubUrl(info: Pick<HubInfo, 'port'>): string {
  return `http://127.0.0.1:${info.port}`;
}

/** Reads the hub file of a project and returns its hub if that hub is alive. */
export async function findHub(root: string): Promise<HubInfo | null> {
  let info: HubInfo;
  try {
    info = JSON.parse(readFileSync(hubFile(root), 'utf8')) as HubInfo;
  } catch {
    return null;
  }
  try {
    const response = await fetch(`${hubUrl(info)}/health`, { signal: AbortSignal.timeout(800) });
    const body = (await response.json()) as { id?: string };
    return body.id === projectId(root) ? info : null;
  } catch {
    return null;
  }
}

/**
 * Returns the hub of a project, starting one when none is running.
 * The hub is a child process that stops by itself once the processes that asked for it are gone.
 */
export async function ensureHub(root: string): Promise<HubInfo> {
  const running = await findHub(root);
  if (running) {
    await fetch(`${hubUrl(running)}/api/parent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-better-editor-token': running.token },
      body: JSON.stringify({ pid: process.pid }),
    }).catch(() => undefined);
    return running;
  }

  const main = fileURLToPath(new URL('./main.js', import.meta.url));
  const child = spawn(process.execPath, [main, '--root', root, '--parent', String(process.pid)], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });

  return new Promise<HubInfo>((resolve, reject) => {
    let output = '';
    const fail = (reason: string): void => reject(new Error(`better-editor: the hub did not start (${reason}).`));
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
