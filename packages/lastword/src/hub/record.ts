import type { BackReason, Refusal } from '../shared/why.js';
import type { Census } from './census.js';
import { bytesAt } from './files.js';
import { fromRoot, placeIn, plainPath, safeName } from './paths.js';
import { secretLike } from './secrets.js';

/** One file as one run of the agent left it, whole: what it held before and after. `null` is no file. */
export interface FileTurn {
  /** The file, from the project folder, with `/` between its parts. */
  file: string;
  before: string | null;
  after: string | null;
  /** The calls that made the one of the other, in order. Not known of a run that an earlier version of Last Word kept. */
  calls?: Call[];
}

/** What one run of the dev server's own agent did to the project's files. */
export interface Wrote {
  files: FileTurn[];
  /** Folders the run made for files it created, outermost first. */
  dirs?: string[];
  /** Why nothing may be written from this record, when it misses something. */
  incomplete?: Refusal<BackReason>;
}

/** A tool call that changes a file, as Claude Code's Edit and Write take it. */
export interface Call {
  tool: string;
  input: Record<string, unknown>;
  /** As a run prints it: true when the tool said it was done, false when it failed, left out until it says. */
  done?: boolean;
  /** The call made a file that was not there. */
  made?: boolean;
}

/** How many files one run may change and still be kept. */
const MAX_FILES = 50;

/** A record that cannot be written from, and why. */
export const incomplete = (code: BackReason, file?: string): Wrote => ({ files: [], incomplete: { code, ...(file === undefined ? {} : { file }) } });

/** A record without the contents of a file that may hold secrets, which an earlier version of Last Word may have kept. */
export function noSecrets(turn: Wrote): Wrote {
  const secret = turn.files.find((one) => secretLike(one.file));
  return secret ? incomplete('secret', secret.file) : turn;
}

/** One run of the agent while it goes on: what the files held before it, and what it has changed so far. */
export class Turn {
  /** Every call of the run that changes a file, in order. */
  readonly calls: Call[] = [];
  /** Calls whose change was given already, by `settle`. */
  private readonly told = new Set<Call>();
  /** What the files hold that Last Word wrote itself meanwhile. */
  private readonly written = new Map<string, string | null>();

  /** `root` is the project folder as the agent may name it, which need not be as the file system does. */
  constructor(
    private readonly census: Census,
    private readonly root = census.root,
  ) {}

  /** Whether a call names this file. */
  names(file: string): boolean {
    return this.calls.some((call) => this.fileOf(call) === file);
  }

  /**
   * What the run made of one file so far, just before Last Word writes that file itself; null when it changed nothing.
   * Undefined when the calls do not explain what the file holds. What is given here is not given again.
   */
  settle(file: string): FileTurn | null | undefined {
    const its = this.calls.filter((call) => !this.told.has(call) && this.fileOf(call) === file);
    if (!its.length) return null;
    const made = this.made(file, its);
    if (!made) return undefined;
    for (const call of made.by) this.told.add(call);
    this.written.set(file, made.after);
    return made.before === made.after ? null : asTurn(file, made);
  }

  /** Last Word wrote a file itself. What the run makes of it from here on starts from that. */
  wrote(file: string, text: string | null): void {
    this.written.set(file, text);
  }

  /**
   * What the run did to the files its calls name, but for what `settle` gave. A file is kept only when the calls,
   * replayed on what it held, give exactly what it holds now. `after` is a census for a run that was cut off: no file
   * it did not name may have changed, but by Last Word.
   */
  end(after?: Census): Wrote {
    const named = new Map<string, Call[]>();
    for (const call of this.calls) {
      if (typeof call.input.file_path !== 'string') continue;
      const file = this.fileOf(call);
      if (file === null) return incomplete('outside-project', call.input.file_path);
      if (!safeName(file)) return incomplete('not-kept', file);
      if (secretLike(file)) return incomplete('secret', file);
      named.set(file, [...(named.get(file) ?? []), ...(this.told.has(call) ? [] : [call])]);
    }
    if (named.size > MAX_FILES) return incomplete('too-much');
    const others = after ? (this.census.changed(after) ?? ['']).filter((file) => !named.has(file)) : [];
    if (others.some((file) => !this.written.has(file) || textIn(this.census.root, file) !== this.written.get(file))) return incomplete('cut-off');

    const files: FileTurn[] = [];
    const dirs = new Set<string>();
    for (const [file, its] of named) {
      const made = this.made(file, its);
      if (made === undefined) return incomplete('not-kept', file);
      if (!made) return incomplete('changed-meanwhile', file);
      if (made.before !== made.after) files.push(asTurn(file, made));
      if (made.after === null || this.census.before(file) !== null) continue;
      const parts = file.split('/');
      for (let i = 1; i < parts.length; i++) {
        const dir = parts.slice(0, i).join('/');
        if (!this.census.had(dir)) dirs.add(dir);
      }
    }
    return { files, ...(dirs.size ? { dirs: [...dirs].sort((a, b) => a.split('/').length - b.split('/').length) } : {}) };
  }

  private fileOf({ input }: Call): string | null {
    const path = input.file_path;
    return typeof path !== 'string' ? null : (fromRoot(this.census.root, path) ?? fromRoot(this.root, path));
  }

  /** What these calls made of a file. Null when they do not explain what it holds, undefined when that is not known. */
  private made(file: string, calls: Call[]): Made | null | undefined {
    const before = this.written.has(file) ? this.written.get(file) : textOf(this.census.before(file));
    const after = textIn(this.census.root, file);
    if (before === undefined || after === undefined) return undefined;
    const by = whatMade(before, after, calls);
    return by && { before, after, by };
  }
}

interface Made {
  before: string | null;
  after: string | null;
  by: Call[];
}

const asTurn = (file: string, { before, after, by }: Made): FileTurn => ({ file, before, after, calls: by.map(bare) });

/** What a file of the project holds, by its path from the root; undefined when it is not one that is kept whole. */
export const textIn = (root: string, file: string): string | null | undefined => (plainPath(root, file) ? textOf(bytesAt(placeIn(root)(file))) : undefined);

/** What bytes say as text, when the text gives the same bytes again. */
function textOf(bytes: Buffer | null | undefined): string | null | undefined {
  if (!bytes) return bytes;
  const text = bytes.toString('utf8');
  return Buffer.from(text).equals(bytes) ? text : undefined;
}

/** A call that was carried out, with no more than what it did to its file. */
function bare({ tool, input: { content, old_string, new_string, replace_all } }: Call): Call {
  return { tool, input: tool === 'Write' ? { content } : { old_string, new_string, ...(replace_all === true ? { replace_all } : {}) } };
}

/**
 * Those of the calls that, replayed on what a file held, give what it holds now, or null when none do. The run may
 * not have said how its last ones ended: they count when it takes them to get there.
 */
function whatMade(before: string | null, after: string | null, calls: Call[]): Call[] | null {
  const open = calls.filter((call) => call.done === undefined);
  for (let taken = 0; taken <= open.length; taken++) {
    const made = calls.filter((call) => call.done || (call.done === undefined && open.indexOf(call) < taken));
    if (readings(before).some((reading) => givesBy(made, before, after, reading))) return made;
  }
  return null;
}

/** Whether the calls make the one text of the other, when the file is read this way. */
export function givesBy(calls: Call[], before: string | null, after: string | null, { see, lf }: Reading): boolean {
  const from = see(before);
  const to = see(after);
  return from !== undefined && to !== undefined && replayedAll(from, calls, lf).has(to);
}

/** One way to read a file. */
export interface Reading {
  /** What the agent sees when the file holds this text. Undefined when the file cannot be read this way. */
  see(text: string | null): string | null | undefined;
  /** What the file holds when the agent sees this. */
  write(seen: string | null): string | null;
  /** The line ends are Windows ones, which the agent does not see. */
  lf: boolean;
}

/** The ways Claude Code may have read a file: it hides a byte-order mark and Windows line ends from the agent, and writes them back. */
export function readings(text: string | null): Reading[] {
  const found: Reading[] = [{ see: (one) => one, write: (seen) => seen, lf: false }];
  if (text === null) return found;
  const bom = text.startsWith('\ufeff') ? '\ufeff' : '';
  const bare = (one: string | null): string | null | undefined => (one === null ? null : one.startsWith(bom) ? one.slice(bom.length) : undefined);
  if (bom) found.push({ see: bare, write: (seen) => (seen === null ? null : bom + seen), lf: false });
  if (!text.includes('\r\n')) return found;
  found.push({
    see: (one) => {
      const seen = bare(one);
      // Every line end is a Windows one, as the agent's tool writes them back.
      return !seen ? seen : /(^|[^\r])\n/.test(seen) ? undefined : seen.replaceAll('\r\n', '\n');
    },
    write: (seen) => (seen === null ? null : bom + seen.replaceAll('\n', '\r\n')),
    lf: true,
  });
  return found;
}

/**
 * Every text the calls can make of one, or none when there are too many to say. With `once`, a call that replaces a
 * text must find it once, as the agent's tool asks: found twice, it is not known which of the two it stands for.
 */
export function replayedAll(start: string | null, calls: Call[], lf: boolean, once = false): Set<string | null> {
  let texts = new Set<string | null>([start]);
  for (const call of calls) {
    const next = new Set([...texts].flatMap((text) => (once && !findsOnce(call, text, lf) ? [] : replayed(call, text, lf))));
    if (next.size > 16) return new Set();
    texts = next;
  }
  return texts;
}

function findsOnce({ tool, input }: Call, text: string | null, lf: boolean): boolean {
  const from = input.old_string;
  if (tool === 'Write' || input.replace_all === true || typeof from !== 'string' || !from || text === null) return true;
  return standsOnce(text, lf ? from.replaceAll('\r\n', '\n') : from);
}

/** Whether a text holds another in one place only. Of three equal lines, two in a row stand in two places. */
export function standsOnce(text: string, part: string): boolean {
  const at = text.indexOf(part);
  return at !== -1 && at === text.lastIndexOf(part);
}

/** What a file may hold after one call, as Claude Code's Edit and Write make each change. */
function replayed({ tool, input }: Call, text: string | null, lf: boolean): (string | null)[] {
  const plain = (value: unknown): string | null => (typeof value !== 'string' ? null : lf ? value.replaceAll('\r\n', '\n') : value);
  if (tool === 'Write') {
    const content = plain(input.content);
    return content === null ? [] : [content];
  }
  const from = plain(input.old_string);
  const to = plain(input.new_string);
  if (from === null || to === null) return [];
  // An empty old text makes a file that is not there, or fills one that is empty.
  if (from === '') return text ? [] : [to];
  // Taking a line out whole, Claude Code takes its line end with it.
  const olds = to === '' && !from.endsWith('\n') ? [from, `${from}\n`] : [from];
  return olds.flatMap((old) => {
    const at = text?.indexOf(old) ?? -1;
    if (text === null || at === -1) return [];
    return [input.replace_all === true ? text.split(old).join(to) : text.slice(0, at) + to + text.slice(at + old.length)];
  });
}
