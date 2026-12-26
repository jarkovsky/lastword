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
}

/** What one run of the dev server's own agent did to the project's files. */
export interface Wrote {
  files: FileTurn[];
  /** Folders the run made for files it created, outermost first. */
  dirs?: string[];
  /** Why nothing may be written from this record, when it misses something. */
  incomplete?: Refusal<BackReason>;
}

/** A tool call of the agent's that changes a file, as the run printed it. */
export interface Call {
  tool: string;
  input: Record<string, unknown>;
  /** True when the tool said it was done, false when it failed, left out when the run ended before it said. */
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

/**
 * What a run did to the files its calls name. A file is kept only when the calls, replayed on what it held, give
 * exactly what it holds now. `after` is a census for a run that was cut off: no file it did not name may have changed.
 */
export function recordTurn(census: Census, calls: Call[], root = census.root, after?: Census): Wrote {
  const named = new Map<string, Call[]>();
  for (const call of calls) {
    if (typeof call.input.file_path !== 'string') continue;
    const file = fromRoot(census.root, call.input.file_path) ?? fromRoot(root, call.input.file_path);
    if (file === null) return incomplete('outside-project', call.input.file_path);
    if (!safeName(file)) return incomplete('not-kept', file);
    if (secretLike(file)) return incomplete('secret', file);
    named.set(file, [...(named.get(file) ?? []), call]);
  }
  if (named.size > MAX_FILES) return incomplete('too-much');
  if (after && (census.changed(after) ?? ['']).some((file) => !named.has(file))) return incomplete('cut-off');

  const at = placeIn(census.root);
  const files: FileTurn[] = [];
  const dirs = new Set<string>();
  for (const [file, its] of named) {
    const before = textOf(census.before(file));
    const now = plainPath(census.root, file) ? textOf(bytesAt(at(file))) : undefined;
    if (before === undefined || now === undefined) return incomplete('not-kept', file);
    if (!explains(before, now, its)) return incomplete('changed-meanwhile', file);
    if (before === now) continue;
    files.push({ file, before, after: now });
    if (before !== null) continue;
    const parts = file.split('/');
    for (let i = 1; i < parts.length; i++) {
      const dir = parts.slice(0, i).join('/');
      if (!census.had(dir)) dirs.add(dir);
    }
  }
  return { files, ...(dirs.size ? { dirs: [...dirs].sort((a, b) => a.split('/').length - b.split('/').length) } : {}) };
}

/** What bytes say as text, when the text gives the same bytes again. */
function textOf(bytes: Buffer | null | undefined): string | null | undefined {
  if (!bytes) return bytes;
  const text = bytes.toString('utf8');
  return Buffer.from(text).equals(bytes) ? text : undefined;
}

/**
 * Whether the calls, replayed on what a file held, give what it holds now. Claude Code hides a byte-order mark and
 * Windows line ends from the agent and writes them back, so the file is read each of those ways.
 */
function explains(before: string | null, after: string | null, calls: Call[]): boolean {
  if (after === null) return false;
  const readings: { start: string | null; lf: boolean; finish: (text: string) => string }[] = [{ start: before, lf: false, finish: (text) => text }];
  if (before !== null) {
    const bom = before.startsWith('\ufeff') ? '\ufeff' : '';
    const bare = before.slice(bom.length);
    if (bom) readings.push({ start: bare, lf: false, finish: (text) => bom + text });
    if (bare.includes('\r\n')) readings.push({ start: bare.replaceAll('\r\n', '\n'), lf: true, finish: (text) => bom + text.replaceAll('\n', '\r\n') });
  }
  return readings.some(({ start, lf, finish }) => {
    let texts = new Set<string | null>([start]);
    for (const call of calls) {
      if (call.done === false) continue;
      const next = new Set([...texts].flatMap((text) => replayed(call, text, lf)));
      // A call the run never said the end of may or may not have been carried out.
      if (call.done === undefined) for (const text of texts) next.add(text);
      if (next.size > 16) return false;
      texts = next;
    }
    return [...texts].some((text) => text !== null && finish(text) === after);
  });
}

/** What a file may hold after one call, as Claude Code's Edit and Write make each change. */
export function replayed({ tool, input }: Call, text: string | null, lf: boolean): (string | null)[] {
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
