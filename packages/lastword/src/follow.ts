import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, statSync, watch, writeFileSync } from 'node:fs';
import { type ClientRequest, get } from 'node:http';
import { join } from 'node:path';
import { hubUrl, readHubFile } from './hub/ensure.js';
import { type CodeState, TOKEN_HEADER, type WroteEvent } from './shared/protocol.js';

/** How long a dev server waits to listen again once the hub went away, and how long at most while it stays away. */
const FIRST_RETRY_MS = 300;
const LAST_RETRY_MS = 3000;

/** What a dev server holds while it listens to the hub. */
export interface Following {
  /** Says that whoever asks the dev server from now on gets every write up to `number`. */
  took(number: number): void;
  stop(): void;
}

/**
 * Listens to the project's hub from inside a dev server, for as long as it runs: `wrote` hears of each file the hub
 * knows was written. A hub that went away is listened to again when it is back, and what it wrote meanwhile is told then.
 */
export function followHub(root: string, by: string, wrote: (event: WroteEvent, run: string) => void): Following {
  let stopped = false;
  let request: ClientRequest | null = null;
  let run = '';
  let last = 0;

  const hear = (message: WroteEvent | { hello: CodeState }): void => {
    if ('hello' in message) {
      // A hub met for the first time: what it wrote before is in the files this dev server reads anyway.
      if (!run) last = message.hello.written;
      // Another hub counts from 1 again, and tells next all that it wrote so far.
      else if (run !== message.hello.run) last = 0;
      run = message.hello.run;
      return;
    }
    last = message.number;
    wrote(message, run);
  };

  const listen = (): Promise<void> =>
    new Promise((resolve) => {
      const hub = readHubFile(root);
      if (!hub) return resolve();
      const query = new URLSearchParams({ by, ...(run ? { run, since: String(last) } : {}) });
      request = get(`${hubUrl(hub)}/dev/events?${query}`, { headers: { [TOKEN_HEADER]: hub.token } }, (response) => {
        if (response.statusCode !== 200) {
          response.resume();
          return resolve();
        }
        let rest = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => {
          const blocks = (rest + chunk).split('\n\n');
          rest = blocks.pop()!;
          for (const block of blocks) {
            const data = block.split('\n').flatMap((line) => (line.startsWith('data: ') ? line.slice(6) : [])).join('\n');
            if (data) hear(JSON.parse(data) as WroteEvent | { hello: CodeState });
          }
        });
        response.on('close', resolve);
      });
      // Listening keeps no dev server running that would end otherwise.
      request.on('socket', (socket) => socket.unref());
      request.on('error', () => resolve());
    });

  void (async () => {
    for (let wait = FIRST_RETRY_MS; !stopped; wait = Math.min(wait * 2, LAST_RETRY_MS)) {
      const began = Date.now();
      await listen();
      if (stopped) return;
      // One that listened for a while starts over with a short wait.
      if (Date.now() - began > LAST_RETRY_MS) wait = FIRST_RETRY_MS;
      await new Promise((done) => setTimeout(done, wait).unref());
    }
  })();

  return {
    took(number) {
      const hub = readHubFile(root);
      if (!hub || stopped) return;
      void fetch(`${hubUrl(hub)}/dev/took`, {
        method: 'POST',
        headers: { [TOKEN_HEADER]: hub.token, 'content-type': 'application/json' },
        body: JSON.stringify({ number, at: Date.now() }),
      }).catch(() => undefined);
    },
    stop() {
      stopped = true;
      request?.destroy();
    },
  };
}

/** What a file holds, in short: two that hold the same have the same mark. A file that is not there has the mark of none. */
export function markOf(path: string): string {
  try {
    return createHash('sha1').update(readFileSync(path)).digest('base64');
  } catch {
    return 'none';
  }
}

/** Tells a file from what it was before, without reading it. */
function stampOf(path: string): string {
  try {
    const { mtimeMs, ctimeMs, size, ino } = statSync(path);
    return `${mtimeMs} ${ctimeMs} ${size} ${ino}`;
  } catch {
    return 'none';
  }
}

/**
 * The files a dev server has read, each as it was then. Nobody may tell it of a file that the person saved, or that
 * git or an agent session of their own wrote. So it can look for itself, which takes some 16 ms for 2,000 files.
 */
export class Loaded {
  private readonly files = new Map<string, string>();

  /** The dev server is about to read a file. */
  reads(path: string): void {
    // Read more than once, it is as old as the oldest of what was read.
    if (!this.files.has(path)) this.files.set(path, stampOf(path));
  }

  /** The dev server heard of a change of a file, and reads it again when it is asked for it. */
  heard(path: string): void {
    this.files.delete(path);
  }

  /** The files that are not what they were when they were read. */
  changed(): { path: string; event: 'change' | 'unlink' }[] {
    const found: { path: string; event: 'change' | 'unlink' }[] = [];
    for (const [path, before] of this.files) {
      const now = stampOf(path);
      if (now !== before) found.push({ path, event: now === 'none' ? 'unlink' : 'change' });
    }
    return found;
  }
}

/** What became of the change of a file that came by. */
export interface Passed {
  /** Whether it is handed on to the page. */
  on: boolean;
  /** The last write the hub told this change with. Left out, only the system's watcher told of it. */
  told?: number;
  /** Whether other files of that write are still to come by. */
  more?: boolean;
  /** The number up to which every write the hub told of has come by. */
  taken: number;
}

/**
 * Which of the changes a dev server hears of are handed on to the page. The hub tells of a write, and the system's
 * watcher may tell of the same one, before or after, or never: the page must get each write once.
 */
export class Changes {
  /** What each file held when a change of it was last handed on, and whether the hub had told of that one. */
  private readonly handed = new Map<string, { mark: string; told: boolean }>();
  /** The writes the hub told of whose files have not all come by: how many are left of each. */
  private readonly open = new Map<number, number>();
  /** The writes the hub has told of for each file, until its change comes by. */
  private readonly coming = new Map<string, { number: number; again: boolean }[]>();
  private highest = 0;

  /** Another hub counts from 1 again: what the one before told of is not waited for. */
  startOver(): void {
    this.open.clear();
    this.coming.clear();
    this.highest = 0;
  }

  /**
   * The hub told of a write. Gives the paths to say a change of to the dev server, as its watcher would. `found` are the
   * files the dev server found by looking: they are part of the write, and handed on whatever was handed on before.
   */
  expect(event: WroteEvent, pathOf: (file: string) => string, found: { path: string; event: 'change' | 'unlink' }[] = []): { path: string; event: 'change' | 'add' | 'unlink' }[] {
    this.highest = Math.max(this.highest, event.number);
    const told = event.files.map((one) => ({ path: pathOf(one.file), event: one.event ?? ('change' as const) }));
    const files = [...told, ...found.filter(({ path }) => !told.some((one) => one.path === path))];
    if (files.length) this.open.set(event.number, files.length);
    for (const { path } of files) this.await(path, event.number, !!event.again || found.some((one) => one.path === path));
    return files;
  }

  /** The dev server found a file that nobody told it of. */
  find(path: string): void {
    this.await(path, 0, true);
  }

  private await(path: string, number: number, again: boolean): void {
    this.coming.set(path, [...(this.coming.get(path) ?? []), { number, again }]);
  }

  /**
   * The change of a file comes by. It is not handed on when the file holds what it held when a change of it was last
   * handed on, and the hub told of one of the two: then both are the same write. Two changes that only the watcher
   * told of are both handed on, as they are without Last Word.
   */
  pass(path: string): Passed {
    const coming = this.coming.get(path) ?? [];
    this.coming.delete(path);
    const told = coming.length > 0;
    const mark = markOf(path);
    const before = this.handed.get(path);
    const same = before?.mark === mark && (told || before.told) && !coming.some((one) => one.again);
    if (!same) this.handed.set(path, { mark, told });
    for (const { number } of coming) this.settle(number);
    const last = Math.max(...coming.map((one) => one.number));
    return { on: !same, ...(told ? { told: last, ...(this.waits(last) ? { more: true } : {}) } : {}), taken: this.taken() };
  }

  /** The next change of a file is handed on, also when nothing in it is new: a page runs an older code of it. */
  handOnAgain(path: string): void {
    this.handed.delete(path);
  }

  private settle(number: number): void {
    const left = (this.open.get(number) ?? 1) - 1;
    if (left > 0) this.open.set(number, left);
    else this.open.delete(number);
  }

  /** The number up to which every write the hub told of has come by. */
  taken(): number {
    return this.open.size ? Math.min(...this.open.keys()) - 1 : this.highest;
  }

  /** Whether a write the hub told of still has a file that did not come by. */
  waits(number: number): boolean {
    return this.open.has(number);
  }
}

/** How long the system is given to tell of anything at all in a folder that is watched since a moment ago. */
const READY_MS = 1000;
/** How long it stays quiet before the one write that is timed. */
const QUIET_MS = 60;

/**
 * Whether the system tells of a file written in `dir` within `ms`. On a computer that has run for long, or is short of
 * memory, and on some network drives and containers, it takes seconds, or never comes.
 */
export async function tellsWithin(dir: string, ms: number): Promise<boolean> {
  const files = ['watch-probe', 'watch-probe-timed'];
  const heard = new Set<string>();
  let wake: () => void = () => undefined;
  const until = async (name: string, most: number, meanwhile?: () => void): Promise<boolean> => {
    for (const end = Date.now() + most; !heard.has(name) && Date.now() < end; ) {
      meanwhile?.();
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Math.min(50, end - Date.now()));
        wake = () => (clearTimeout(timer), resolve());
      });
    }
    return heard.has(name);
  };
  let watcher: ReturnType<typeof watch> | null = null;
  try {
    mkdirSync(dir, { recursive: true });
    // The whole folder, the way a dev server watches a project.
    watcher = watch(dir, { recursive: true }, (_, name) => {
      heard.add(String(name));
      wake();
    });
    watcher.on('error', () => undefined);
    // It may not tell of what was written before it was ready, so the first file is written again and again.
    if (!(await until(files[0], READY_MS, () => writeFileSync(join(dir, files[0]), String(Date.now()))))) return false;
    await new Promise((done) => setTimeout(done, QUIET_MS));
    writeFileSync(join(dir, files[1]), '');
    return await until(files[1], ms);
  } catch {
    // Nothing is known of a folder that cannot be watched, or written to.
    return true;
  } finally {
    watcher?.close();
    for (const file of files) rmSync(join(dir, file), { force: true });
  }
}
