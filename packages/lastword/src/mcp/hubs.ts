import { randomBytes } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type HubInfo, hubAnswers, hubUrl, readHubFile } from '../hub/ensure.js';
import { realPath } from '../hub/paths.js';
import { type AgentWork, type EditResult, type Reported, TOKEN_HEADER } from '../shared/protocol.js';

const SKIPPED_DIRS = new Set(['node_modules', 'dist', 'build', 'out', 'coverage', 'vendor', 'target']);
const MAX_DEPTH = 4;
const MAX_FOLDERS = 3000;
const FOLDERS_TTL_MS = 30_000;
const CALL_MS = 10_000;

/** Folders that could be the root of a dev server: this one, those above it, and every one below it that has a package.json. */
function candidateRoots(start: string): string[] {
  const found = new Set<string>([start]);
  for (let dir = dirname(start), steps = 0; steps < 6 && dir !== dirname(dir); dir = dirname(dir), steps++) found.add(dir);

  let visited = 0;
  const visit = (dir: string, depth: number): void => {
    if (visited++ > MAX_FOLDERS) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    if (entries.some((entry) => entry.isFile() && entry.name === 'package.json')) found.add(dir);
    if (depth >= MAX_DEPTH) return;
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || SKIPPED_DIRS.has(entry.name)) continue;
      visit(join(dir, entry.name), depth + 1);
    }
  };
  visit(start, 0);
  return [...found];
}

/**
 * What the hub files of these folders name: hubs that run, or ran once. A hub file speaks for the folder it lies in
 * and for no other: one that someone put in a folder above the project could name any hub as that of any folder.
 */
function namedHubs(folders: string[]): HubInfo[] {
  return folders.flatMap((folder) => {
    const info = readHubFile(folder);
    if (!info?.port || !info.token || typeof info.root !== 'string') return [];
    const here = realPath(folder);
    return here !== null && realPath(info.root) === here ? [info] : [];
  });
}

/** The hubs of the dev servers running in and around a folder. */
export async function runningHubs(root: string): Promise<HubInfo[]> {
  const named = namedHubs(candidateRoots(root));
  const answers = await Promise.all(named.map((info) => hubAnswers(info, info.root)));
  return named.filter((_, i) => answers[i]);
}

/** One connection to the hub of a running dev server. */
export class HubLink {
  readonly base: string;
  /** The hub says it has edits or variation requests waiting. */
  hasWork = false;
  alive = true;
  private readonly stop = new AbortController();

  constructor(
    readonly info: HubInfo,
    private readonly agent: string,
    private readonly changed: () => void,
    /** This bridge wakes its agent when edits are sent, so the dev server leaves them to it. */
    private readonly wakes = false,
  ) {
    this.base = hubUrl(info);
    void this.listen();
  }

  /** Keeps a stream open to the hub: the hub shows the agent as connected for as long as it lasts. */
  private async listen(): Promise<void> {
    try {
      const response = await fetch(`${this.base}/agent/events?agent=${this.agent}${this.wakes ? '&wakes=1' : ''}`, {
        headers: { [TOKEN_HEADER]: this.info.token },
        signal: this.stop.signal,
      });
      if (!response.ok || !response.body) throw new Error(`status ${response.status}`);
      const decoder = new TextDecoder();
      let buffer = '';
      for await (const chunk of response.body) {
        buffer += decoder.decode(chunk as Uint8Array, { stream: true });
        let end: number;
        while ((end = buffer.indexOf('\n\n')) !== -1) {
          const message = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          for (const line of message.split('\n')) {
            if (!line.startsWith('data:')) continue;
            try {
              const data = JSON.parse(line.slice(5)) as { work?: boolean };
              if (typeof data.work === 'boolean') {
                this.hasWork = data.work;
                this.changed();
              }
            } catch {
              // Not for us.
            }
          }
        }
      }
    } catch {
      // The dev server stopped, or this link was closed.
    }
    this.alive = false;
    this.changed();
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await fetch(`${this.base}${path}${path.includes('?') ? '&' : '?'}agent=${this.agent}`, {
      method,
      headers: { [TOKEN_HEADER]: this.info.token, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(CALL_MS),
    });
    if (!response.ok) throw new Error(`The dev server answered ${response.status}.`);
    return (await response.json()) as T;
  }

  /** Takes everything the hub has waiting. The hub marks it as being worked on. */
  async take(): Promise<AgentWork> {
    const work = await this.call<AgentWork>('GET', '/agent/work?wait=0');
    this.hasWork = false;
    return work;
  }

  /** Says whether the agent is waiting. The hub answers whether it has work, counting what this agent left unreported. */
  async setWaiting(waiting: boolean): Promise<void> {
    const answer = await this.call<{ work?: boolean }>('POST', '/agent/waiting', { waiting }).catch(() => undefined);
    if (waiting && answer?.work) this.hasWork = true;
  }

  report(results: EditResult[]): Promise<{ results: Reported[] }> {
    return this.call('POST', '/agent/results', { results });
  }

  answerVariation(id: string, options: string[], failure?: string): Promise<unknown> {
    return this.call('POST', '/agent/variations', { id, options, failure });
  }

  async close(): Promise<void> {
    if (this.alive) await this.call('POST', '/agent/bye').catch(() => undefined);
    this.stop.abort();
  }
}

export interface TakenWork {
  link: HubLink;
  work: AgentWork;
}

/** Finds the hubs of the dev servers running in a project and keeps a link to each. */
export class Hubs {
  readonly agent = randomBytes(6).toString('hex');
  private links = new Map<string, HubLink>();
  private folders: string[] = [];
  private foldersAt = 0;
  private listeners = new Set<() => void>();
  private looking: Promise<HubLink[]> | null = null;

  constructor(
    readonly root: string,
    private readonly wakes = false,
  ) {}

  get all(): HubLink[] {
    return [...this.links.values()].filter((link) => link.alive);
  }

  /** Looks for dev servers that started or stopped. Two looks at once would each open a link to a new hub: they share one. */
  discover(): Promise<HubLink[]> {
    this.looking ??= this.look().finally(() => {
      this.looking = null;
    });
    return this.looking;
  }

  private async look(): Promise<HubLink[]> {
    const now = Date.now();
    if (now - this.foldersAt > FOLDERS_TTL_MS) {
      this.folders = candidateRoots(this.root);
      this.foldersAt = now;
    }
    const seen = new Set<string>();
    for (const info of namedHubs(this.folders)) {
      const key = `${info.root}\n${info.port}\n${info.token}`;
      seen.add(key);
      if (this.links.get(key)?.alive) continue;
      if (!(await hubAnswers(info, info.root))) continue;
      this.links.set(key, new HubLink(info, this.agent, () => this.signal(), this.wakes));
    }
    for (const [key, link] of this.links) {
      if (link.alive && seen.has(key)) continue;
      this.links.delete(key);
      void link.close();
    }
    return this.all;
  }

  /** Takes the waiting work of every hub that says it has some. */
  async take(): Promise<TakenWork[]> {
    const taken: TakenWork[] = [];
    for (const link of this.all) {
      if (!link.hasWork) continue;
      try {
        const work = await link.take();
        if (work.edits.length || work.variations.length) taken.push({ link, work });
      } catch {
        // The dev server went away between the signal and the request. Its edits stay with it.
      }
    }
    return taken;
  }

  /** Resolves when a hub has something new to say, or when the time is up. */
  nextSignal(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const done = (): void => {
        clearTimeout(timer);
        this.listeners.delete(done);
        signal?.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      this.listeners.add(done);
      signal?.addEventListener('abort', done, { once: true });
    });
  }

  /** Calls back whenever a hub's state changes. Returns a function that stops it. */
  watch(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private signal(): void {
    for (const listener of [...this.listeners]) listener();
  }

  async setWaiting(waiting: boolean): Promise<void> {
    await Promise.all(this.all.map((link) => link.setWaiting(waiting)));
  }

  async close(): Promise<void> {
    await Promise.all([...this.links.values()].map((link) => link.close()));
    this.links.clear();
  }
}
