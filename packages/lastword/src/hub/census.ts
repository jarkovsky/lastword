import type { Stats } from 'node:fs';
import { lstat, readFile, readdir, realpath } from 'node:fs/promises';
import { MAX_FILE } from './files.js';
import { NEVER_WRITTEN, placeIn } from './paths.js';
import { secretLike } from './secrets.js';

/** How many files a census looks at, and how much of them it reads, before it says it did not see everything. */
const MAX_SEEN = 20_000;
const MAX_READ = 32 * 1024 * 1024;
/** How long before a census a file must have been left alone to be known by its times: a disk may give two writes the same one. */
const SETTLED_MS = 2_000;
/** How many files the disk is asked about at a time. */
const AT_ONCE = 16;

/** Folders a census does not look in: what is installed or generated. A file the agent changes there is not kept. */
const NOT_LOOKED_IN = new Set([
  ...NEVER_WRITTEN, '.next', '.turbo', '.vercel', '.cache', '.output', '.svelte-kit', '.nuxt',
  '.parcel-cache', 'coverage', 'dist', 'build', 'out', 'storybook-static',
]);
/** Files a census does not read: an agent's tools change text. */
const NOT_TEXT = /\.(png|jpe?g|gif|webp|avif|ico|bmp|tiff?|heic|woff2?|ttf|otf|eot|mp[34]|m4a|webm|mov|avi|wav|ogg|flac|pdf|zip|gz|tgz|br|zst|7z|rar|jar|wasm|node|exe|dll|so|dylib|psd|sketch|fig|sqlite|db)$/i;

/** What tells whether a file or a folder changed. */
type Stamp = Pick<Stats, 'ino' | 'size' | 'mtimeMs' | 'ctimeMs'>;

/** A file a census came upon. One that is no plain file, that is not read, or that changed meanwhile has no bytes. */
interface Seen {
  path: string;
  plain: boolean;
  stamp: Stamp | null;
  bytes: Buffer | null;
  /** It changed while the census was taken. */
  moved?: boolean;
}

/** For tests: called where another program may change the files while a census is taken. */
export interface Gathering {
  /** Just after a folder was listed. */
  listed?(dir: string): void;
  /** Just after a file was read. */
  read?(file: string): void;
}

/** The project's files as a run finds them. Anything that changed while the census was taken counts as not known. */
export class Census {
  private constructor(
    /** The project folder, as the file system names it. */
    readonly root: string,
    private readonly files: Map<string, Seen>,
    /** Every folder looked in, by its path from the root, which is ''. */
    private readonly dirs: Set<string>,
    /** Folders whose entries changed while the census was taken. */
    private readonly unsettled: Set<string>,
    /** Whether every file in the folders looked in was seen. */
    private readonly whole: boolean,
    /** When it was begun. */
    private readonly at: number,
  ) {}

  /**
   * Takes a census a few files at a time, so that the hub answers meanwhile. `last` is one taken before: a file that
   * was not touched since is not read again.
   */
  static async gather(given: string, meanwhile: Gathering = {}, last?: Census): Promise<Census> {
    const began = Date.now();
    const root = await realpath(given).catch(() => null);
    if (root === null) return new Census(given, new Map(), new Set(['']), new Set(), false, began);
    const at = placeIn(root);
    const { files, dirs, whole } = await walk(at, meanwhile);
    await fewAtATime(files, async (file) => {
      file.stamp = await stampAt(at(file.path));
    });
    const read = toRead(files);
    for (const file of read) file.bytes = last?.stillHeld(file) ?? null;
    await fewAtATime(read.filter((file) => !file.bytes), async (file) => {
      file.bytes = await readFile(at(file.path)).catch(() => null);
      meanwhile.read?.(file.path);
    });
    // Looked at once more when all is read, so that what is known is what the files hold at the end.
    await fewAtATime(read, async (file) => {
      file.moved = !same(file.stamp, await stampAt(at(file.path)));
      if (file.moved || file.bytes?.length !== file.stamp?.size) file.bytes = null;
    });
    const unsettled = new Set<string>();
    await fewAtATime([...dirs], async ([dir, stamp]) => {
      if (!same(stamp, await stampAt(at(dir)))) unsettled.add(dir);
    });
    return new Census(root, new Map(files.map((file) => [file.path, file])), new Set(dirs.keys()), unsettled, whole, began);
  }

  /** What a file held, when it was not touched since. */
  private stillHeld({ path, stamp }: Seen): Buffer | null {
    const seen = this.files.get(path);
    return seen?.bytes && same(seen.stamp, stamp) && seen.stamp!.ctimeMs < this.at - SETTLED_MS ? seen.bytes : null;
  }

  /** What a file held: its bytes, null when there was no file, undefined when that is not known. */
  before(file: string): Buffer | null | undefined {
    const seen = this.files.get(file);
    return seen ? (seen.bytes ?? undefined) : this.missing(file) === 'none' ? null : undefined;
  }

  /** Whether what a file held is not known because it changed, or came, while the census was taken. */
  moved(file: string): boolean {
    return this.files.get(file)?.moved ?? this.missing(file) === 'moved';
  }

  /** What it means that a file was not seen. */
  private missing(file: string): 'none' | 'moved' | 'unknown' {
    if (!this.whole || this.files.has(file)) return 'unknown';
    // Not seen: there was none, unless it is behind a link or in a folder not looked in, or came meanwhile.
    const parts = file.split('/');
    let listedIn = '';
    for (let i = 1; i < parts.length; i++) {
      const dir = parts.slice(0, i).join('/');
      if (this.dirs.has(dir)) {
        listedIn = dir;
        continue;
      }
      if (NOT_LOOKED_IN.has(parts[i - 1]) || this.files.has(dir)) return 'unknown';
      break;
    }
    return this.unsettled.has(listedIn) ? 'moved' : 'none';
  }

  /** Whether a folder was there. */
  had(dir: string): boolean {
    return this.dirs.has(dir);
  }

  /** The files that a later census finds changed, made or gone, or null when either did not see them all. */
  changed(now: Census): string[] | null {
    if (!this.whole || !now.whole) return null;
    const found = [...now.files.keys()].filter((file) => !this.files.has(file));
    for (const [file, was] of this.files) {
      const is = now.files.get(file);
      const kept = is && (was.bytes && is.bytes ? was.bytes.equals(is.bytes) : was.stamp?.size === is.stamp?.size && was.stamp?.mtimeMs === is.stamp?.mtimeMs);
      if (!kept) found.push(file);
    }
    return found;
  }
}

/** Lists the files of the project, folder by folder, with a stamp of each folder. */
async function walk(at: (path: string) => string, meanwhile: Gathering): Promise<{ files: Seen[]; dirs: Map<string, Stamp | null>; whole: boolean }> {
  const files: Seen[] = [];
  const dirs = new Map<string, Stamp | null>();
  let whole = true;
  const visit = async (dir: string): Promise<void> => {
    // Stamped before it is listed: an entry that comes or goes after that changes the folder's time.
    dirs.set(dir, await stampAt(at(dir)));
    const entries = await readdir(at(dir), { withFileTypes: true }).catch(() => null);
    meanwhile.listed?.(dir);
    if (!entries) whole = false;
    for (const entry of entries ?? []) {
      if (!whole) return;
      const path = dir ? `${dir}/${entry.name}` : entry.name;
      if (!entry.isDirectory()) {
        if (files.length >= MAX_SEEN) whole = false;
        else files.push({ path, plain: entry.isFile(), stamp: null, bytes: null });
      } else if (!NOT_LOOKED_IN.has(entry.name)) await visit(path);
    }
  };
  await visit('');
  return { files, dirs, whole };
}

/** The files a census reads: plain text of a size that is kept, never one that may hold secrets, up to `MAX_READ` in all. */
function toRead(files: Seen[]): Seen[] {
  let read = 0;
  return files.filter(({ path, plain, stamp }) => {
    if (!stamp || !plain || NOT_TEXT.test(path) || secretLike(path) || stamp.size > MAX_FILE || read + stamp.size > MAX_READ) return false;
    read += stamp.size;
    return true;
  });
}

const stampAt = (path: string): Promise<Stamp | null> => lstat(path).then(({ ino, size, mtimeMs, ctimeMs }) => ({ ino, size, mtimeMs, ctimeMs }), () => null);
const same = (was: Stamp | null, is: Stamp | null): boolean =>
  !!was && !!is && was.ino === is.ino && was.size === is.size && was.mtimeMs === is.mtimeMs && was.ctimeMs === is.ctimeMs;

/** Does `work` for each item, `AT_ONCE` at a time. */
async function fewAtATime<T>(items: T[], work: (item: T) => Promise<void>): Promise<void> {
  const left = items.values();
  const worker = async (): Promise<void> => {
    for (const item of left) await work(item);
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
}
