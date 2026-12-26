import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, watch, writeFileSync } from 'node:fs';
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

/** What became of the change of a file that came by. */
export interface Passed {
  /** Whether it is handed on to the page. */
  on: boolean;
  /** The last write the hub told this change with. Left out, only the system's watcher told of it. */
  told?: number;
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

  /** The hub told of a write. Gives the paths to say a change of to the dev server, as its watcher would. */
  expect(event: WroteEvent, pathOf: (file: string) => string): { path: string; event: 'change' | 'add' | 'unlink' }[] {
    this.highest = Math.max(this.highest, event.number);
    const files = event.files.map((one) => ({ path: pathOf(one.file), event: one.event ?? ('change' as const) }));
    this.open.set(event.number, files.length);
    for (const { path } of files) this.coming.set(path, [...(this.coming.get(path) ?? []), { number: event.number, again: !!event.again }]);
    return files;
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
    return { on: !same, ...(told ? { told: Math.max(...coming.map((one) => one.number)) } : {}), taken: this.taken() };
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

/**
 * How long the system takes to tell of a file written in `dir`, in ms, or null when it did not within `most`. On a
 * computer that has run for long, or is short of memory, it can take seconds, or never come.
 */
export function watcherDelay(dir: string, most = 1000): Promise<number | null> {
  return new Promise((resolve) => {
    const file = join(dir, 'watch-probe');
    let wrote = 0;
    let done = false;
    const finish = (ms: number | null): void => {
      if (done) return;
      done = true;
      clearInterval(writing);
      clearTimeout(timer);
      watcher?.close();
      rmSync(file, { force: true });
      resolve(ms);
    };
    let watcher: ReturnType<typeof watch> | null = null;
    try {
      mkdirSync(dir, { recursive: true });
      // The whole folder, the way a dev server watches a project.
      watcher = watch(dir, { recursive: true }, () => wrote && finish(Date.now() - wrote));
      watcher.on('error', () => finish(null));
    } catch {
      // Without a watcher there is nothing to measure.
    }
    // It may not tell of what was written before it was ready, so the file is written again and again.
    const writing = setInterval(() => {
      wrote ||= Date.now();
      writeFileSync(file, String(Date.now()));
    }, 50);
    const timer = setTimeout(() => finish(null), most);
    if (!watcher) finish(null);
  });
}
