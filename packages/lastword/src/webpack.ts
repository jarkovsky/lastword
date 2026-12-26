import { statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type Following, followHub } from './follow.js';
import type { WroteEvent } from './shared/protocol.js';

/** The parts of webpack this uses. Its own types are not imported, so that every version of them fits. */
type Times = Map<string, unknown>;
type Changed = (error: Error | null, fileTimes?: Times, contextTimes?: Times, changes?: Set<string>, removals?: Set<string>) => void;
interface Watcher {
  getInfo?(): { changes?: Set<string>; removals?: Set<string>; fileTimeInfoEntries: Times; contextTimeInfoEntries: Times };
  getFileTimeInfoEntries?(): Times;
  getContextTimeInfoEntries?(): Times;
  getAggregatedChanges?(): Set<string>;
  getAggregatedRemovals?(): Set<string>;
}
interface WatchFileSystem {
  watch(files: Iterable<string>, dirs: Iterable<string>, missing: Iterable<string>, startTime: number, options: unknown, callback: Changed, early: (file: string, time: number) => void): Watcher;
}
interface Tappable<Arguments extends unknown[]> {
  tap(name: string, heard: (...values: Arguments) => void): void;
}
export interface Compiler {
  watchFileSystem: WatchFileSystem | null;
  inputFileSystem: { purge?(path: string): void } | null;
  hooks: { afterEnvironment: Tappable<[]>; done: Tappable<[unknown]> };
}

interface ToldFile {
  path: string;
  event: 'change' | 'add' | 'unlink';
}

/** What webpack waits with for a change, between two builds. */
interface Waiting {
  files: Iterable<string>;
  /** When the build before it began to read them. */
  since: number;
  inner: Watcher;
  fire: Changed;
  early: (file: string, time: number) => void;
  /** What the hub told of while it waited. */
  told: ToldFile[];
}

const NAME = 'LastWord';

/**
 * What webpack's watcher knows of the files, with what the hub told of put right: without a time for a file, webpack
 * asks the disk, which is what knows. A watcher that has not heard of the write still holds the time before it.
 */
function infoOf({ inner, told }: Waiting): Required<NonNullable<ReturnType<NonNullable<Watcher['getInfo']>>>> {
  const info = inner.getInfo?.();
  const fileTimeInfoEntries = new Map(info?.fileTimeInfoEntries ?? inner.getFileTimeInfoEntries?.() ?? []);
  const contextTimeInfoEntries = new Map(info?.contextTimeInfoEntries ?? inner.getContextTimeInfoEntries?.() ?? []);
  const changes = new Set(info?.changes ?? inner.getAggregatedChanges?.());
  const removals = new Set(info?.removals ?? inner.getAggregatedRemovals?.());
  for (const { path, event } of told) {
    fileTimeInfoEntries.delete(path);
    (event === 'unlink' ? removals : changes).add(path);
    // A file that is new or gone changes what its folder holds.
    if (event !== 'change') contextTimeInfoEntries.delete(dirname(path));
  }
  return { changes, removals, fileTimeInfoEntries, contextTimeInfoEntries };
}

/** The files of the app that were saved since webpack last read them, or that are gone. */
function savedSince({ files, since }: Waiting): ToldFile[] {
  const found: ToldFile[] = [];
  for (const path of files) {
    if (/[\\/]node_modules[\\/]/.test(path)) continue;
    const saved = statSync(path, { throwIfNoEntry: false })?.ctimeMs;
    if (saved === undefined) found.push({ path, event: 'unlink' });
    else if (saved >= since) found.push({ path, event: 'change' });
  }
  return found;
}

/** One compiler that is told of the hub's writes. Next.js has three: for the browser, the server and the edge. */
class Told {
  private waiting: Waiting | null = null;
  /** Writes it was told of while it built, for when it waits again. */
  private queued: { number: number; files: ToldFile[]; look?: boolean }[] = [];
  /** Writes it builds now. */
  private building: number[] = [];

  constructor(
    private readonly compiler: Compiler,
    private readonly built: (numbers: number[]) => void,
  ) {
    compiler.hooks.afterEnvironment.tap(NAME, () => {
      const inner = compiler.watchFileSystem;
      if (!inner) return;
      compiler.watchFileSystem = {
        watch: (files, dirs, missing, startTime, options, callback, early) => {
          // Webpack is told of a change once: by its own watcher, or by the hub.
          const fire: Changed = (...values) => {
            if (this.waiting !== waiting) return;
            this.waiting = null;
            callback(...values);
          };
          const waiting: Waiting = { files, since: startTime, fire, early, inner: {}, told: [] };
          this.waiting = waiting;
          waiting.inner = inner.watch(files, dirs, missing, startTime, options, fire, early);
          // What it was told of while it built may have been written after it read the file.
          if (this.queued.length) setImmediate(() => this.hand());
          // Webpack asks the watcher what it knows when it starts to build, which is after it heard of a change.
          return {
            ...waiting.inner,
            getInfo: () => infoOf(waiting),
            getFileTimeInfoEntries: () => infoOf(waiting).fileTimeInfoEntries,
            getContextTimeInfoEntries: () => infoOf(waiting).contextTimeInfoEntries,
            getAggregatedChanges: () => infoOf(waiting).changes,
            getAggregatedRemovals: () => infoOf(waiting).removals,
          };
        },
      };
    });
    compiler.hooks.done.tap(NAME, () => {
      const numbers = this.building;
      this.building = [];
      this.built(numbers);
    });
  }

  tell(number: number, files: ToldFile[], look?: boolean): void {
    this.queued.push({ number, files, look });
    this.hand();
  }

  /** Hands webpack what it was told of, as its watcher would, if it waits for a change now. */
  private hand(): void {
    const { waiting, queued, compiler } = this;
    if (!waiting || !queued.length) return;
    this.queued = [];
    const numbers = queued.map((one) => one.number);
    const read = new Set(waiting.files);
    // A file that is new or gone changes what a folder holds, which any build may have asked.
    const mine = queued.flatMap((one) => one.files).filter(({ path, event }) => event !== 'change' || read.has(path));
    if (queued.some((one) => one.look)) mine.push(...savedSince(waiting).filter(({ path }) => !mine.some((one) => one.path === path)));
    if (!mine.length) return this.built(numbers);

    waiting.told.push(...mine);
    for (const { path, event } of mine) {
      compiler.inputFileSystem?.purge?.(path);
      if (event !== 'change') compiler.inputFileSystem?.purge?.(dirname(path));
    }
    this.building.push(...numbers);
    const { fileTimeInfoEntries, contextTimeInfoEntries, changes, removals } = infoOf(waiting);
    waiting.early(mine[0].path, Date.now());
    waiting.fire(null, fileTimeInfoEntries, contextTimeInfoEntries, changes, removals);
  }
}

/** The compilers of this process, told of the writes of one project's hub. */
class Telling {
  private readonly compilers = new Set<Told>();
  private following: Following | null = null;
  /** The writes that compilers still build: how many of them, for each. */
  private readonly open = new Map<number, number>();
  private highest = 0;
  private run = '';

  constructor(private readonly root: string) {}

  add(compiler: Compiler): void {
    this.compilers.add(new Told(compiler, (numbers) => this.built(numbers)));
    // The system may tell webpack of a written file seconds late, or never. The hub knows of its writes at once.
    this.following ??= followHub(this.root, 'webpack', (event, run) => this.hear(event, run));
  }

  private hear(event: WroteEvent, run: string): void {
    if (run !== this.run) {
      // Another hub counts from 1 again: what the one before told of is not waited for.
      this.run = run;
      this.open.clear();
      this.highest = 0;
    }
    this.highest = Math.max(this.highest, event.number);
    const files = event.files.map((one) => ({ path: join(this.root, one.file), event: one.event ?? ('change' as const) }));
    this.open.set(event.number, this.compilers.size);
    for (const one of this.compilers) one.tell(event.number, files, event.look);
  }

  private built(numbers: number[]): void {
    for (const number of numbers) {
      const left = (this.open.get(number) ?? 1) - 1;
      if (left > 0) this.open.set(number, left);
      else this.open.delete(number);
    }
    if (numbers.length) this.following?.took(this.open.size ? Math.min(...this.open.keys()) - 1 : this.highest);
  }
}

const tellings = new Map<string, Telling>();

/** A webpack plugin that tells the compiler of each file the project's hub knows was written, the moment it is. */
export function toldPlugin(root: string): { apply(compiler: Compiler): void } {
  return {
    apply(compiler) {
      let telling = tellings.get(root);
      if (!telling) tellings.set(root, (telling = new Telling(root)));
      telling.add(compiler);
    },
  };
}
