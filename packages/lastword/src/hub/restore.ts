import { createHash, randomBytes } from 'node:crypto';
import {
  type Dirent,
  type Stats,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { lstat, readFile, readdir, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { secretLike } from './secrets.js';

/**
 * The second thing Last Word writes into source files by itself: code that the agent the dev server runs
 * wrote for a note, taken out again or put in again exactly as it was. Nothing else in the package writes a
 * source file but this module and `direct.ts`, which writes the words of a retyped text.
 *
 * Before a run of its own agent on a note, the hub takes a census of the project: every file it may change,
 * whole (`Census`). After the run it keeps, for each file the agent's tool calls name, what the file held
 * before and after (`recordTurn`), and only when the calls, played on the file as it was, give exactly what
 * the file holds now: anything else changed it too, and then nothing is kept to write from. A record that
 * misses anything says why (`Wrote.incomplete`), and is never written from. A file that may hold secrets
 * (`secrets.ts`) is never read for a census, kept in a record or written: a run that changed one is not kept.
 *
 * Writing (`writePlan`) is certain or does not happen. At the moment of writing every file is checked first:
 * the record is complete, each file is, byte for byte, in the state the record says it is in now, and each
 * path lies inside the project, through no link, outside `node_modules`, `.git` and `.lastword`, and is not a
 * file that may hold secrets. Only when
 * all pass is anything written, each file to one beside it and then renamed over it, checked once more just
 * before; if one fails, those already written go back, and after writing every file is read back. Each refusal
 * gives its reason in the dev server's words; `shared/why.ts` turns them into what a person reads.
 */

/** One file as one turn of the agent left it, whole: what it held before and after. `null` is no file. */
export interface FileTurn {
  /** The file, from the project folder, with `/` between its parts. */
  file: string;
  before: string | null;
  after: string | null;
}

/** What one turn of the dev server's own agent did to the project's files. */
export interface Wrote {
  files: FileTurn[];
  /** Folders the turn made for files it created, outermost first. */
  dirs?: string[];
  /** Why this record cannot be written from, when it cannot. */
  incomplete?: string;
}

/** A tool call of the agent's that changes a file, as the run printed it. */
export interface Call {
  tool: string;
  input: Record<string, unknown>;
  /** True when the tool said it was done, false when it failed, left out when the run ended before it said. */
  done?: boolean;
}

/** What is written: each file from the state it must be in now to the one it is to be in. */
export interface Plan {
  changes: { file: string; from: string | null; to: string | null }[];
  /** Folders to make before the files, outermost first. */
  make: string[];
  /** Folders to take away after the files, when nothing is left in them, innermost first. */
  clear: string[];
}

export type Restored = { ok: true; files: string[] } | { ok: false; why: string };

/** How large a file may be and still be kept whole. */
export const MAX_FILE = 1024 * 1024;
/** How many files one turn may change and still be kept. */
export const MAX_FILES = 50;
/** How many files a census looks at, and how much of them it reads, before it says it did not see everything. */
const MAX_SEEN = 20_000;
const MAX_READ = 32 * 1024 * 1024;
/** How many files a census that lets the hub answer meanwhile asks the disk about at a time. */
const AT_ONCE = 16;

/** Folders a census does not look in: what is installed, generated or Last Word's own. A file the agent changes there is not kept. */
const NOT_LOOKED_IN = new Set([
  'node_modules', '.git', '.lastword', '.next', '.turbo', '.vercel', '.cache', '.output', '.svelte-kit', '.nuxt',
  '.parcel-cache', 'coverage', 'dist', 'build', 'out', 'storybook-static',
]);
/** Folders nothing is ever written in, whatever a record says. */
const NEVER_WRITTEN = new Set(['node_modules', '.git', '.lastword']);
/** Files a census does not read: an agent's tools change text. */
const NOT_TEXT = /\.(png|jpe?g|gif|webp|avif|ico|bmp|tiff?|heic|woff2?|ttf|otf|eot|mp[34]|m4a|webm|mov|avi|wav|ogg|flac|pdf|zip|gz|tgz|br|zst|7z|rar|jar|wasm|node|exe|dll|so|dylib|psd|sketch|fig|sqlite|db)$/i;

// The dev server's reasons. `shared/why.ts` knows each by how it begins.
export const NO_RECORD = 'there is no record of what was changed for the note';
export const NOT_COMPLETE = 'the record is not complete';
export const OWN_ONLY = "an agent of the person's own worked on the note";
export const SHARED = 'the run had other changes as well';
export const TOO_MUCH = 'more was changed than is kept';
export const UNTOLD = 'the run was cut off, and a file it did not name has changed';
export const CUT_SHORT = 'an earlier write was cut short and could not be undone';
const notKept = (file: string): string => `a file is not kept whole: ${file}`;
const secretNotKept = (file: string): string => `a file that may hold secrets is not kept: ${file}`;
const secretNotWritten = (file: string): string => `a file that may hold secrets is not written: ${file}`;
const outside = (file: string): string => `a file is outside the project: ${file}`;
const besides = (file: string): string => `something besides the agent changed a file while it worked: ${file}`;
const between = (file: string): string => `a file changed between the agent's turns: ${file}`;
export const since = (file: string): string => `a file changed since the agent wrote it: ${file}`;
const inTheWay = (file: string): string => `a file is in the way: ${file}`;
const notToWrite = (file: string): string => `a file is not one Last Word may write: ${file}`;
const notWritten = (file: string, error: unknown): string => `a file could not be written: ${file}: ${messageOf(error)}`;
const notBack = (file: string): string => `a file did not read back as written: ${file}`;

/** A record of one turn that cannot be written from, and why. */
export const incomplete = (why: string): Wrote => ({ files: [], incomplete: why });

/** Why a record cannot be written from, in the dev server's words, or nothing when it can. */
export function notComplete(turn: Wrote): string | undefined {
  const why = turn.incomplete;
  return why === undefined || why.startsWith(NOT_COMPLETE) ? why : `${NOT_COMPLETE}: ${why}`;
}

/**
 * A record that holds no file that may hold secrets: the record itself, or, when it names one, one that is not
 * complete and holds nothing. `recordTurn` never makes such a record; one that an earlier version of Last Word kept
 * is let go of this way when it is read.
 */
export function noSecrets(turn: Wrote): Wrote {
  const secret = turn.files.find((one) => secretLike(one.file));
  return secret ? incomplete(`${NOT_COMPLETE}: ${secretNotKept(secret.file)}`) : turn;
}

/**
 * What the project's files held when a run began, kept until it ends.
 *
 * A census is taken in four steps, the same whether it is taken at once (`take`) or a few files at a time while the
 * hub answers meanwhile (`gather`): it lists the folders it looks in, one after another, noting each as it lists it;
 * notes each file it came upon; reads those it keeps, in the order it came upon them, until it has read as much as
 * it may; and notes every file it read and every folder again. A file or a folder that changed between the two
 * notes changed while the census was taken: such a file is seen and not read, and a file not found in such a folder
 * may have come since. So a census is what the files held at its end, as far as it says it knows, and one that
 * takes a while is as certain as one taken at once.
 */
export class Census {
  private constructor(
    /** The project folder, as the file system names it. */
    readonly root: string,
    /** Each file seen, by its path from the root: its bytes, or null for one seen and not read, and its size and time. */
    private readonly files: Map<string, { bytes: Buffer | null; size: number; mtimeMs: number }>,
    /** Every folder seen, by its path from the root; the root is ''. */
    private readonly dirs: Set<string>,
    /** Whether every file in the folders looked in was seen. */
    private readonly whole: boolean,
    /** Folders whose entries changed while the census was taken. */
    private readonly unsettled: Set<string> = new Set(),
  ) {}

  /** Takes a census at once: nothing else is done meanwhile. */
  static take(root: string): Census {
    const real = realpathSync.native(root);
    const at = placeIn(real);
    const listedAt = new Map<string, Stamp | null>();
    const walking = walk();
    let step = walking.next();
    while (!step.done) {
      const dir = step.value;
      listedAt.set(dir, stampNow(at(dir)));
      step = walking.next(listNow(at(dir)));
    }
    const walked = step.value;
    const stamps = walked.files.map((one) => stampNow(at(one.path)));
    const chosen = toRead(walked.files, stamps);
    const bytes = chosen.map((index) => readNow(at(walked.files[index].path)));
    const again = [...chosen.map((index) => walked.files[index].path), ...walked.dirs].map((path) => stampNow(at(path)));
    return Census.made(real, walked, stamps, chosen, bytes, listedAt, again);
  }

  /**
   * Takes the same census a few files at a time, so that the hub answers requests while it is taken. What it finds
   * is what `take` would find at the moment it ends. A project folder that cannot be found is a census that saw nothing.
   */
  static async gather(root: string, meanwhile: Gathering = {}): Promise<Census> {
    let real: string;
    try {
      real = await realpath(root);
    } catch {
      return new Census(root, new Map(), new Set(['']), false);
    }
    const at = placeIn(real);
    const listedAt = new Map<string, Stamp | null>();
    const walking = walk();
    let step = walking.next();
    while (!step.done) {
      const dir = step.value;
      // Noted before it is listed: an entry that comes or goes after the note changes the folder's time.
      listedAt.set(dir, await stampLater(at(dir)));
      const entries = await listLater(at(dir));
      meanwhile.listed?.(dir);
      step = walking.next(entries);
    }
    const walked = step.value;
    const stamps = await fewAtATime(walked.files, (one) => stampLater(at(one.path)));
    const chosen = toRead(walked.files, stamps);
    const bytes = await fewAtATime(chosen, async (index) => {
      const read = await readLater(at(walked.files[index].path));
      meanwhile.read?.(walked.files[index].path);
      return read;
    });
    const again = await fewAtATime([...chosen.map((index) => walked.files[index].path), ...walked.dirs], (path) => stampLater(at(path)));
    return Census.made(real, walked, stamps, chosen, bytes, listedAt, again);
  }

  /** A census from what its steps found. `again` notes the files read, in the order read, and then every folder. */
  private static made(
    root: string,
    walked: Walked,
    stamps: (Stamp | null)[],
    chosen: number[],
    bytes: (Buffer | null)[],
    listedAt: Map<string, Stamp | null>,
    again: (Stamp | null)[],
  ): Census {
    const files = new Map<string, { bytes: Buffer | null; size: number; mtimeMs: number }>();
    walked.files.forEach((one, index) => files.set(one.path, { bytes: null, size: stamps[index]?.size ?? -1, mtimeMs: stamps[index]?.mtimeMs ?? -1 }));
    chosen.forEach((index, order) => {
      const read = bytes[order];
      // A file that changed while the census was taken is seen and not read: what it held at the end is not known.
      if (read && read.length === stamps[index]?.size && sameStamp(stamps[index], again[order])) files.get(walked.files[index].path)!.bytes = read;
    });
    const unsettled = new Set(walked.dirs.filter((dir, order) => !sameStamp(listedAt.get(dir), again[chosen.length + order])));
    return new Census(root, files, new Set(walked.dirs), walked.whole, unsettled);
  }

  /** What a file held when the census was taken: its bytes, null when there was no file, undefined when that is not known. */
  before(file: string): Buffer | null | undefined {
    if (this.files.has(file)) return this.files.get(file)!.bytes ?? undefined;
    if (!this.whole) return undefined;
    // Not seen: there was none, unless it is in a folder that was not looked in, or behind a link, or one whose
    // entries changed while the census was taken.
    const parts = file.split('/');
    let listedIn = '';
    for (let i = 1; i < parts.length; i++) {
      const dir = parts.slice(0, i).join('/');
      if (this.dirs.has(dir)) {
        listedIn = dir;
        continue;
      }
      if (NOT_LOOKED_IN.has(parts[i - 1]) || this.files.has(dir)) return undefined;
      break;
    }
    return this.unsettled.has(listedIn) ? undefined : null;
  }

  /** Whether a folder was there when the census was taken. */
  had(dir: string): boolean {
    return this.dirs.has(dir);
  }

  /**
   * The files that are not as the census found them, made or gone, or null when it could not see them all. `now` is a
   * census of the files as they are, taken here when not given.
   */
  changed(now: Census = Census.take(this.root)): string[] | null {
    if (!this.whole || !now.whole) return null;
    const found: string[] = [];
    for (const [file, was] of this.files) {
      const is = now.files.get(file);
      const same = !!is && (was.bytes && is.bytes ? was.bytes.equals(is.bytes) : was.size === is.size && was.mtimeMs === is.mtimeMs);
      if (!same) found.push(file);
    }
    for (const file of now.files.keys()) if (!this.files.has(file)) found.push(file);
    return found;
  }
}

/** For tests: called where another program may change the files while a census is taken a few at a time. */
export interface Gathering {
  /** Just after a folder was listed. */
  listed?(dir: string): void;
  /** Just after a file was read. */
  read?(file: string): void;
}

/** A file a census came upon: its path from the root, its name, and whether it is a plain file. */
interface Met {
  path: string;
  name: string;
  plain: boolean;
}

/** The files a census came upon, in that order, the folders it looked in, and whether it saw every file in them. */
interface Walked {
  files: Met[];
  dirs: string[];
  whole: boolean;
}

/**
 * The folders a census looks in and the files in them, in the order it comes upon them: each folder as the file
 * system lists it, a folder in it before what comes after that folder. It asks for a folder's entries by yielding
 * the folder, and is given them, or null when the folder cannot be listed.
 */
function* walk(): Generator<string, Walked, Dirent[] | null> {
  const files: Met[] = [];
  const dirs: string[] = [''];
  let whole = true;
  function* visit(dir: string): Generator<string, void, Dirent[] | null> {
    const entries = yield dir;
    if (!entries) {
      whole = false;
      return;
    }
    for (const entry of entries) {
      if (!whole) return;
      const path = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (NOT_LOOKED_IN.has(entry.name)) continue;
        dirs.push(path);
        yield* visit(path);
        continue;
      }
      if (files.length >= MAX_SEEN) {
        whole = false;
        return;
      }
      // A link, or anything else that is not a plain file, is seen and never kept.
      files.push({ path, name: entry.name, plain: entry.isFile() });
    }
  }
  yield* visit('');
  return { files, dirs, whole };
}

/**
 * Which of the files a census came upon it reads, in the order it came upon them: plain text files of a size that is
 * kept, never one that may hold secrets, until as much as it may read is spoken for, by the sizes it noted.
 */
function toRead(files: Met[], stamps: (Stamp | null)[]): number[] {
  const chosen: number[] = [];
  let read = 0;
  files.forEach((one, index) => {
    const size = stamps[index]?.size;
    if (size === undefined || !one.plain || NOT_TEXT.test(one.name) || secretLike(one.name) || size > MAX_FILE || read + size > MAX_READ) return;
    chosen.push(index);
    read += size;
  });
  return chosen;
}

/** What a census notes of a file or a folder, to tell whether it changed while the census was taken. */
interface Stamp {
  ino: number;
  size: number;
  mtimeMs: number;
  ctimeMs: number;
}

const stampOf = ({ ino, size, mtimeMs, ctimeMs }: Stats): Stamp => ({ ino, size, mtimeMs, ctimeMs });
const sameStamp = (was: Stamp | null | undefined, is: Stamp | null | undefined): boolean =>
  !!was && !!is && was.ino === is.ino && was.size === is.size && was.mtimeMs === is.mtimeMs && was.ctimeMs === is.ctimeMs;
/** Where a path from the root is on the disk. */
const placeIn = (root: string) => (path: string): string => (path ? join(root, ...path.split('/')) : root);

function stampNow(path: string): Stamp | null {
  try {
    return stampOf(lstatSync(path));
  } catch {
    return null;
  }
}

function listNow(path: string): Dirent[] | null {
  try {
    return readdirSync(path, { withFileTypes: true });
  } catch {
    return null;
  }
}

function readNow(path: string): Buffer | null {
  try {
    return readFileSync(path);
  } catch {
    return null;
  }
}

const stampLater = (path: string): Promise<Stamp | null> => lstat(path).then(stampOf, () => null);
const listLater = (path: string): Promise<Dirent[] | null> => readdir(path, { withFileTypes: true }).catch(() => null);
const readLater = (path: string): Promise<Buffer | null> => readFile(path).catch(() => null);

/** Does `work` for each item, `AT_ONCE` at a time, and gives what it gave in the items' order. `work` never fails. */
async function fewAtATime<T, R>(items: T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, worker));
  return results;
}

/**
 * What a run did to the files its tool calls name, from a census taken before it and the files as they are now.
 * A file is kept only when the calls, played in order on what it held, give what it holds now, byte for byte.
 * `ended` says the run printed its end: everything it printed before that was read. A run that was cut off may
 * have changed a file without the line that says so reaching the hub, so then no file it did not name may have changed;
 * `now`, a census taken once it was over, says what has, and one is taken here when it is not given. A file that may
 * hold secrets is not kept, so a run that names one is not kept at all, and the file itself is never read here.
 */
export function recordTurn(census: Census, calls: Call[], root = census.root, ended = true, now?: Census): Wrote {
  const named = new Map<string, Call[]>();
  for (const call of calls) {
    if (!/^(Edit|Write|MultiEdit)$/.test(call.tool) || typeof call.input.file_path !== 'string') continue;
    const file = fromRoot(census.root, call.input.file_path) ?? fromRoot(root, call.input.file_path);
    if (file === null) return incomplete(`${NOT_COMPLETE}: ${outside(call.input.file_path)}`);
    if (!safeName(file)) return incomplete(`${NOT_COMPLETE}: ${notKept(file)}`);
    if (secretLike(file)) return incomplete(`${NOT_COMPLETE}: ${secretNotKept(file)}`);
    named.set(file, [...(named.get(file) ?? []), call]);
  }
  if (named.size > MAX_FILES) return incomplete(`${NOT_COMPLETE}: ${TOO_MUCH}`);
  if (!ended && (census.changed(now) ?? ['']).some((file) => !named.has(file))) return incomplete(`${NOT_COMPLETE}: ${UNTOLD}`);
  const files: FileTurn[] = [];
  const dirs = new Set<string>();
  for (const [file, its] of named) {
    if (!plainPath(census.root, file)) return incomplete(`${NOT_COMPLETE}: ${notKept(file)}`);
    const was = census.before(file);
    const now = stateOf(census.root, file);
    if (was === undefined || now === undefined) return incomplete(`${NOT_COMPLETE}: ${notKept(file)}`);
    const before = was === null ? null : textOf(was);
    const after = now === null ? null : textOf(now);
    if (before === undefined || after === undefined) return incomplete(`${NOT_COMPLETE}: ${notKept(file)}`);
    if (!explains(before, after, its)) return incomplete(`${NOT_COMPLETE}: ${besides(file)}`);
    if (before === after) continue;
    files.push({ file, before, after });
    if (before === null) {
      const parts = file.split('/');
      for (let i = 1; i < parts.length; i++) {
        const dir = parts.slice(0, i).join('/');
        if (!census.had(dir)) dirs.add(dir);
      }
    }
  }
  return { files, ...(dirs.size ? { dirs: [...dirs].sort((a, b) => a.split('/').length - b.split('/').length) } : {}) };
}

/** What takes the files from how the last of these turns left them to how the first found them. */
export function planBack(turns: Wrote[]): Plan | { why: string } {
  if (!turns.length) return { why: NO_RECORD };
  const missing = turns.find((turn) => turn.incomplete !== undefined);
  if (missing) return { why: notComplete(missing)! };
  const first = new Map<string, string | null>();
  const last = new Map<string, string | null>();
  for (const turn of turns) {
    for (const one of turn.files) {
      // A turn that found a file other than the one before it left it: something else changed it in between.
      if (last.has(one.file) && last.get(one.file) !== one.before) return { why: between(one.file) };
      if (!first.has(one.file)) first.set(one.file, one.before);
      last.set(one.file, one.after);
    }
  }
  const changes = [...first]
    .filter(([file, before]) => last.get(file) !== before)
    .map(([file, before]) => ({ file, from: last.get(file)!, to: before }));
  const clear = [...new Set(turns.flatMap((turn) => turn.dirs ?? []))].sort((a, b) => b.split('/').length - a.split('/').length);
  return { changes, make: [], clear };
}

/** What takes the files from how a turn found them to how it left them. */
export function planAgain(turn: Wrote): Plan | { why: string } {
  const why = notComplete(turn);
  if (why !== undefined) return { why };
  return { changes: turn.files.map((one) => ({ file: one.file, from: one.before, to: one.after })), make: [...(turn.dirs ?? [])], clear: [] };
}

/**
 * Where the files of one turn stand now: all as they were before it, all as it left them, or neither, with the first
 * file that is in neither state. A version of a note that a hub put in to try is found this way when the hub starts again.
 */
export function standing(rootGiven: string, turn: Wrote): { at: 'before' | 'after' } | { at: 'neither'; file: string } {
  let root: string;
  try {
    root = realpathSync.native(rootGiven);
  } catch {
    return { at: 'neither', file: '.' };
  }
  const is = (now: Buffer | null | undefined, state: string | null): boolean =>
    state === null ? now === null : now instanceof Buffer && now.equals(Buffer.from(state, 'utf8'));
  let before = true;
  let after = true;
  for (const one of turn.files) {
    const now = safeName(one.file) && plainPath(root, one.file) ? stateOf(root, one.file) : undefined;
    const wasBefore = is(now, one.before);
    const wasAfter = is(now, one.after);
    if (!wasBefore && !wasAfter) return { at: 'neither', file: one.file };
    before &&= wasBefore;
    after &&= wasAfter;
  }
  // A file between the two, one before and one after, is neither as well.
  if (after) return { at: 'after' };
  if (before) return { at: 'before' };
  return { at: 'neither', file: turn.files.find((one) => !is(stateOf(root, one.file), one.after))?.file ?? '.' };
}

/** What is undone, last first, when one file of several cannot be written. */
type Step =
  | { kind: 'dir'; path: string }
  | { kind: 'replaced'; target: string; backup: string | null; was: Buffer; file: string }
  | { kind: 'created'; target: string; file: string }
  | { kind: 'deleted'; target: string; backup: string; file: string };

/**
 * What a write is about to do, kept in `.lastword` while it does it, so that a hub that was killed in the middle
 * can undo it when it starts again (`recover`). States are told by a hash of their bytes; null is no file.
 */
interface Journal {
  items: { file: string; temp: string | null; backup: string | null; from: string | null; to: string | null }[];
  /** Folders it makes, outermost first. */
  dirs: string[];
}

const journalOf = (root: string): string => join(root, '.lastword', 'writing.json');

/** For tests: called where another program may save a file in the middle of a write. */
export interface Meanwhile {
  /** Just before a file is replaced. */
  replacing?(file: string): void;
  /** After every file was replaced, before they are read back. */
  readingBack?(): void;
}

/** Writes a plan into the project, when every file is as the plan says it is now. Whole, or not at all. */
export function writePlan(rootGiven: string, { changes: all, make, clear }: Plan, meanwhile: Meanwhile = {}): Restored {
  // A file that ends as it starts is not written at all.
  const plan = { changes: all.filter((change) => change.from !== change.to), make, clear };
  let root: string;
  try {
    root = realpathSync.native(rootGiven);
  } catch (error) {
    return { ok: false, why: notWritten('.', error) };
  }
  const at = (file: string): string => join(root, ...file.split('/'));
  // A write that was cut short is undone before anything else is written.
  recover(root);
  if (exists(journalOf(root))) return { ok: false, why: CUT_SHORT };

  // Every file first: nothing is written unless all of them are as the record says.
  for (const change of plan.changes) {
    const refused = refusal(root, change.file, change.from);
    if (refused) return { ok: false, why: refused };
  }
  for (const dir of [...plan.make, ...plan.clear]) {
    if (!safeName(dir) || !plainPath(root, dir, true)) return { ok: false, why: notToWrite(dir) };
  }

  const tempOf = (target: string): string => join(dirname(target), `.${basename(target)}.lastword-${randomBytes(4).toString('hex')}`);
  const items = plan.changes.map((change) => {
    const target = at(change.file);
    return {
      change,
      target,
      temp: change.to === null ? null : tempOf(target),
      backup: change.from === null ? null : tempOf(target),
    };
  });
  const toMake = plan.make.map(at).filter((path) => !exists(path));
  const journal: Journal = {
    items: items.map(({ change, temp, backup }) => ({ file: change.file, temp, backup, from: hashOf(change.from), to: hashOf(change.to) })),
    dirs: toMake,
  };
  const journalFile = journalOf(root);
  try {
    mkdirSync(dirname(journalFile), { recursive: true });
    writeFileSync(`${journalFile}.tmp`, JSON.stringify(journal));
    renameSync(`${journalFile}.tmp`, journalFile);
  } catch (error) {
    // Without the note, a hub killed in the middle of the write could not undo it.
    rmSafe(`${journalFile}.tmp`);
    return { ok: false, why: notWritten('.lastword/writing.json', error) };
  }

  const steps: Step[] = [];
  const written = new Set<string>();
  /** Undoes what was done, last first, but for the file named `keep`, which someone else has written since. */
  const undo = (keep?: string): string[] => {
    const failed: string[] = [];
    for (const step of steps.reverse()) {
      if (step.kind !== 'dir' && step.file === keep) {
        if (step.kind !== 'created' && step.backup) rmSafe(step.backup);
        continue;
      }
      try {
        if (step.kind === 'dir') rmdirSync(step.path);
        else if (step.kind === 'created') unlinkSync(step.target);
        else if (step.kind === 'deleted') renameSync(step.backup, step.target);
        else if (step.backup) renameSync(step.backup, step.target);
        else {
          // No second name could be made for the file: what it held is known, byte for byte.
          const temp = tempOf(step.target);
          writeFileSync(temp, step.was, { flag: 'wx' });
          renameSync(temp, step.target);
        }
      } catch (error) {
        if (step.kind !== 'dir') failed.push(`${step.file} (${messageOf(error)})`);
      }
    }
    for (const item of items) if (item.temp && !written.has(item.change.file)) rmSafe(item.temp);
    return failed;
  };
  const fail = (why: string, keep?: string): Restored => {
    const failed = undo(keep);
    if (!failed.length) rmSafe(journalFile);
    return { ok: false, why: failed.length ? `${why}; and could not put back as it was: ${failed.join(', ')}` : why };
  };

  let writing = '.';
  try {
    for (const path of toMake) {
      mkdirSync(path);
      steps.push({ kind: 'dir', path });
    }
    // Everything new is written beside its file before any file changes: a disk that is full stops it here.
    for (const { change, target, temp } of items) {
      if (temp === null || change.to === null) continue;
      writing = change.file;
      const mode = modeOf(target);
      writeFileSync(temp, Buffer.from(change.to, 'utf8'), { flag: 'wx', ...(mode === undefined ? {} : { mode }) });
    }
  } catch (error) {
    return fail(notWritten(writing, error));
  }

  for (const { change, target, temp, backup } of items) {
    meanwhile.replacing?.(change.file);
    // Checked once more just before the file is replaced: someone may have saved it a moment ago.
    const refused = refusal(root, change.file, change.from);
    if (refused) return fail(refused);
    try {
      if (change.from === null) {
        // A link to the new file fails when something has come to be where it goes, where a rename would replace it.
        linkSync(temp!, target);
        steps.push({ kind: 'created', target, file: change.file });
        written.add(change.file);
        unlinkSync(temp!);
      } else if (change.to === null) {
        renameSync(target, backup!);
        steps.push({ kind: 'deleted', target, backup: backup!, file: change.file });
      } else {
        const was = Buffer.from(change.from, 'utf8');
        let second: string | null = backup;
        try {
          linkSync(target, backup!);
        } catch {
          second = null;
        }
        renameSync(temp!, target);
        written.add(change.file);
        steps.push({ kind: 'replaced', target, backup: second, was, file: change.file });
      }
    } catch (error) {
      return fail(notWritten(change.file, error));
    }
  }

  // Read back: every file holds what was written. One that does not was written by someone else just now: it keeps
  // what they wrote, and the others go back.
  meanwhile.readingBack?.();
  for (const change of plan.changes) {
    const now = stateOf(root, change.file);
    const right = change.to === null ? now === null : now instanceof Buffer && now.equals(Buffer.from(change.to, 'utf8'));
    if (!right) return fail(notBack(change.file), change.file);
  }
  for (const step of steps) if ((step.kind === 'replaced' && step.backup) || step.kind === 'deleted') rmSafe(step.backup!);
  rmSafe(journalFile);
  // Folders the agent made for files it created, when nothing else came to be in them.
  for (const dir of plan.clear) {
    try {
      rmdirSync(at(dir));
    } catch {
      // Not empty, or not there: left as it is.
    }
  }
  return { ok: true, files: plan.changes.map((change) => change.file) };
}

/**
 * Undoes a write that a hub killed in its middle left behind, from its journal: every file it had already
 * written, and only while that file still holds exactly what it wrote, goes back to what it held; what it
 * wrote beside the files goes. Returns the files put back. Nothing happens when there is no such write.
 */
export function recover(rootGiven: string): string[] {
  let root: string;
  try {
    root = realpathSync.native(rootGiven);
  } catch {
    return [];
  }
  const file = journalOf(root);
  let journal: Journal;
  try {
    journal = JSON.parse(readFileSync(file, 'utf8')) as Journal;
    if (!Array.isArray(journal?.items) || !Array.isArray(journal.dirs)) throw new Error('not a journal');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') rmSafe(file);
    return [];
  }
  const back: string[] = [];
  let whole = true;
  /** A file of the write's own, beside its target: only such a name is ever taken away or renamed here. */
  const own = (path: string | null, target: string): path is string =>
    !!path && dirname(path) === dirname(target) && basename(path).startsWith(`.${basename(target)}.lastword-`);
  for (const item of [...journal.items].reverse()) {
    if (typeof item?.file !== 'string' || !safeName(item.file)) continue;
    const target = join(root, ...item.file.split('/'));
    const now = hashOf(bytesAt(target));
    try {
      if (item.from === null) {
        // It created the file: it goes while it is what was written.
        if (item.to !== null && now === item.to) {
          unlinkSync(target);
          back.push(item.file);
        }
      } else if (own(item.backup, target) && hashOf(bytesAt(item.backup)) === item.from) {
        // What the file held is still there under the second name: it comes back where the write had replaced or removed it.
        if ((item.to === null && now === null) || (item.to !== null && now === item.to)) {
          renameSync(item.backup, target);
          back.push(item.file);
        } else if (now === item.from) {
          rmSafe(item.backup);
        } else {
          whole = false;
        }
      }
    } catch {
      whole = false;
    }
    if (own(item.temp, target)) rmSafe(item.temp);
  }
  for (const dir of [...journal.dirs].reverse()) {
    if (typeof dir !== 'string' || relative(root, dir).startsWith('..')) continue;
    try {
      rmdirSync(dir);
    } catch {
      // Not empty, or not there.
    }
  }
  // A journal that could not be undone in full stays, and nothing more is written until it is.
  if (whole) rmSafe(file);
  return back;
}

/** The bytes of a plain file, however many names it has; null when there is nothing, undefined for anything else. */
function bytesAt(path: string): Buffer | null | undefined {
  try {
    const stat = lstatSync(path);
    return stat.isFile() && stat.size <= MAX_FILE ? readFileSync(path) : undefined;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? null : undefined;
  }
}

function hashOf(state: string | Buffer | null | undefined): string | null {
  if (state === null || state === undefined) return state === null ? null : 'other';
  return createHash('sha256').update(typeof state === 'string' ? Buffer.from(state, 'utf8') : state).digest('hex');
}

/** Why a file cannot be written from the state `from`, or null when it can. */
function refusal(root: string, file: string, from: string | null): string | null {
  // Never read or written, whatever a record says: no record holds one (`noSecrets`), and writing one would take a copy.
  if (secretLike(file)) return secretNotWritten(file);
  if (!safeName(file) || !plainPath(root, file)) return notToWrite(file);
  // A file with another name besides would keep its old bytes under that name when this one is replaced.
  if ((bytesAt(join(root, ...file.split('/'))) ?? null) !== null && stateOf(root, file) === undefined) return notToWrite(file);
  const now = stateOf(root, file);
  if (from === null) return now === null ? null : inTheWay(file);
  if (!(now instanceof Buffer) || !now.equals(Buffer.from(from, 'utf8'))) return since(file);
  return null;
}

/** A path from the root, with `/` between its parts, when it lies inside it. */
function fromRoot(root: string, path: string): string | null {
  const absolute = isAbsolute(path) ? path : join(root, path);
  const inside = relative(root, absolute);
  if (!inside || inside.startsWith('..') || isAbsolute(inside)) return null;
  return inside.split(sep).join('/');
}

/** A path from the root that names no folder above it or itself, and none of those nothing is written in. */
function safeName(file: string): boolean {
  const parts = file.split('/');
  return !!file && !isAbsolute(file) && !file.includes('\\') && !file.includes('\0') && parts.every((part) => part && part !== '.' && part !== '..' && !NEVER_WRITTEN.has(part));
}

/**
 * Whether a path from the root runs through real folders only and ends at a plain file, a real folder when
 * `folder`, or at nothing; named as the file system names it, so that on a disk that ignores case
 * `src/card.tsx` is not taken for another file than `src/Card.tsx`.
 */
function plainPath(root: string, file: string, folder = false): boolean {
  const parts = file.split('/');
  let at = root;
  for (let i = 0; i < parts.length; i++) {
    const next = join(at, parts[i]);
    let stat: Stats;
    try {
      stat = lstatSync(next);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return false;
      return canonical(at);
    }
    const last = i === parts.length - 1;
    if (last ? !(folder ? stat.isDirectory() : stat.isFile()) : !stat.isDirectory()) return false;
    at = next;
  }
  return canonical(at);
}

function canonical(path: string): boolean {
  try {
    return realpathSync.native(path) === path;
  } catch {
    return false;
  }
}

/** A file's bytes, null when there is nothing at its path, undefined when it is not a plain file that is kept. */
function stateOf(root: string, file: string): Buffer | null | undefined {
  const path = join(root, ...file.split('/'));
  let stat: Stats;
  try {
    stat = lstatSync(path);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? null : undefined;
  }
  // A file with another name besides would keep its old bytes under that name when this one is replaced.
  if (!stat.isFile() || stat.nlink > 1 || stat.size > MAX_FILE) return undefined;
  try {
    return readFileSync(path);
  } catch {
    return undefined;
  }
}

/** Text that comes back as the same bytes, or undefined for anything else. */
function textOf(bytes: Buffer): string | undefined {
  const text = bytes.toString('utf8');
  return Buffer.from(text, 'utf8').equals(bytes) ? text : undefined;
}

function exists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

function modeOf(path: string): number | undefined {
  try {
    return lstatSync(path).mode & 0o7777;
  } catch {
    return undefined;
  }
}

function rmSafe(path: string): void {
  try {
    unlinkSync(path);
  } catch {
    // Gone already.
  }
}

function messageOf(error: unknown): string {
  const code = (error as NodeJS.ErrnoException)?.code;
  return code ?? String((error as Error)?.message ?? error);
}

// ---- Playing the agent's calls ----

/**
 * Whether the calls, played in order on what a file held, give what it holds now. Claude Code shows the agent
 * a file without its byte-order mark and with plain line ends, and writes it back with them, so each of those
 * readings is tried. A call the run never said the end of may or may not have been carried out.
 */
function explains(before: string | null, after: string | null, calls: Call[]): boolean {
  if (after === null) return false;
  const readings: { start: string | null; lf: boolean; finish: (text: string) => string }[] = [{ start: before, lf: false, finish: (text) => text }];
  if (before !== null) {
    const bom = before.startsWith('﻿') ? '﻿' : '';
    const bare = before.slice(bom.length);
    if (bom) readings.push({ start: bare, lf: false, finish: (text) => bom + text });
    if (bare.includes('\r\n')) readings.push({ start: bare.replaceAll('\r\n', '\n'), lf: true, finish: (text) => bom + text.replaceAll('\n', '\r\n') });
  }
  return readings.some(({ start, lf, finish }) => {
    let texts = new Set<string | null>([start]);
    for (const call of calls) {
      if (call.done === false) continue;
      const next = new Set<string | null>();
      for (const text of texts) {
        for (const made of played(call, text, lf)) next.add(made);
        if (call.done === undefined) next.add(text);
      }
      if (next.size > 16) return false;
      texts = next;
    }
    for (const text of texts) if (text !== null && finish(text) === after) return true;
    return false;
  });
}

/** What a file may hold after one call, as Claude Code's tools make each change. */
function played(call: Call, text: string | null, lf: boolean): string[] {
  const plain = (value: unknown): string | null => (typeof value !== 'string' ? null : lf ? value.replaceAll('\r\n', '\n') : value);
  if (call.tool === 'Write') {
    const content = plain(call.input.content);
    return content === null ? [] : [content];
  }
  const edits = call.tool === 'MultiEdit' ? (Array.isArray(call.input.edits) ? (call.input.edits as Record<string, unknown>[]) : []) : [call.input];
  if (!edits.length) return [];
  let texts: (string | null)[] = [text];
  for (const edit of edits) {
    const from = plain(edit?.old_string);
    const to = plain(edit?.new_string);
    if (from === null || to === null) return [];
    texts = texts.flatMap((one) => replaced(one, from, to, edit?.replace_all === true));
    if (!texts.length) return [];
  }
  return texts.filter((one): one is string => one !== null);
}

function replaced(text: string | null, from: string, to: string, all: boolean): string[] {
  // An empty old text makes a file that is not there, or fills one that is empty.
  if (from === '') return text === null || text === '' ? [to] : [];
  if (text === null) return [];
  const results: string[] = [];
  const once = (old: string): void => {
    const at = text.indexOf(old);
    if (at === -1) return;
    results.push(all ? text.split(old).join(to) : text.slice(0, at) + to + text.slice(at + old.length));
  };
  once(from);
  // Taking a line out whole, Claude Code takes its line end with it.
  if (to === '' && !from.endsWith('\n') && text.includes(`${from}\n`)) once(`${from}\n`);
  return results;
}
