import { parseStrict } from '../core/ast.js';
import type { Change, SaidVersion } from '../shared/protocol.js';
import { bytesAt, statOf } from './files.js';
import { fromRoot, placeIn, plainPath, realPath, safeName } from './paths.js';
import { type Call, type FileTurn, type Wrote, callAt, incomplete } from './record.js';
import { swapOnce, swapped } from './replace.js';
import { secretLike } from './secrets.js';

/**
 * A version of a note is said, not built: an agent names the changes that make it, and changes no file. The hub
 * works them out here, on the files as they are, into whole files it can put in the code and take out again.
 */

/** How many files a version may change and how much they may hold, how long its line may be, and how many versions an answer may hold. */
const MAX_FILES = 20;
const MAX_CHARS = 8 * 1024 * 1024;
const MAX_SAYS = 160;
const MAX_SAID = 8;

/**
 * What a version's changes make of the project's files: each file whole, before and after, and the place of each change
 * in it, which tells them from what is changed in the same files later. Nothing is written.
 * A change that does not fit the code exactly gives a record that says why, and that is never written from.
 *
 * `under` is the version that the code holds now, if one is in. Every version is made from the code without any,
 * so its files are taken as they were before it, and the folders it made as not there.
 */
export function filesOf(rootGiven: string, changes: Change[], under?: Wrote): Wrote {
  const root = realPath(rootGiven);
  if (root === null) return incomplete('not-allowed', '.');
  const at = placeIn(root);
  const files = new Map<string, FileTurn & { calls: Call[] }>();
  const held = new Map(under?.files.map((turn) => [turn.file, turn]));
  for (const change of changes) {
    const file = fromRoot(root, change.file);
    if (file === null || !safeName(file) || !plainPath(root, file)) return incomplete('not-allowed', change.file);
    if (secretLike(file)) return incomplete('secret', file);
    let turn = files.get(file);
    if (!turn) {
      const now = textAt(at(file));
      if (now === undefined) return incomplete('not-kept', file);
      const live = held.get(file);
      // Changed since the version was put in: what was under it is not known any more.
      if (live && now !== live.after && now !== live.before) return incomplete('changed-since', file);
      const text = live ? live.before : now;
      files.set(file, (turn = { file, before: text, after: text, calls: [] }));
    }
    if (change.from === '') {
      // A new file, and only that: one that is there is changed by what it holds.
      if (turn.after !== null) return incomplete('in-the-way', file);
      turn.calls.push({ tool: 'Edit', input: { old_string: '', new_string: change.to } });
      turn.after = change.to;
    } else {
      const swap = turn.after === null ? null : swapOnce(turn.after, change.from, change.to);
      if (!swap) return incomplete('does-not-fit', file);
      turn.calls.push(callAt(turn.after!, swap));
      turn.after = swapped(turn.after!, swap);
    }
  }
  const changed = [...files.values()].filter((turn) => turn.before !== turn.after);
  if (!changed.length) return incomplete('no-changes');
  if (changed.length > MAX_FILES || changed.reduce((sum, { before, after }) => sum + (before?.length ?? 0) + (after?.length ?? 0), 0) > MAX_CHARS) return incomplete('too-much');
  const dirs = new Set<string>();
  for (const { file, before } of changed) {
    if (before !== null) continue;
    const parts = file.split('/');
    for (let depth = 1; depth < parts.length; depth++) {
      const dir = parts.slice(0, depth).join('/');
      if (!statOf(at(dir)) || under?.dirs?.includes(dir)) dirs.add(dir);
    }
  }
  return { files: changed, ...(dirs.size ? { dirs: [...dirs].sort((a, b) => a.split('/').length - b.split('/').length) } : {}) };
}

/** What a file holds now, null when it is not there, and undefined when it is not text. */
function textAt(path: string): string | null | undefined {
  const bytes = bytesAt(path);
  const text = bytes?.toString('utf8') ?? null;
  return bytes === undefined || (bytes && !Buffer.from(text!).equals(bytes)) ? undefined : text;
}

/** What `filesOf` made, or why it would not run: a file of code that could be read, and with the version no longer can. */
export function parsed(wrote: Wrote): Wrote {
  const broken = wrote.files.find(({ file, before, after }) => /\.[cm]?[jt]sx?$/.test(file) && after !== null && !parseStrict(after, file) && (before === null || parseStrict(before, file)));
  return broken ? incomplete('does-not-parse', broken.file) : wrote;
}

/** What an agent gave as a version, when it reads as one. */
export function saidVersion(given: unknown): SaidVersion | null {
  const { says, changes } = (given ?? {}) as Record<string, unknown>;
  if (typeof says !== 'string' || !Array.isArray(changes)) return null;
  const read = changes.map((change: Record<string, unknown> | null): Change | null =>
    typeof change?.file === 'string' && typeof change.from === 'string' && typeof change.to === 'string' ? { file: change.file, from: change.from, to: change.to } : null,
  );
  if (read.includes(null)) return null;
  return { says: says.replace(/\s+/g, ' ').trim().slice(0, MAX_SAYS), changes: read as Change[] };
}

/**
 * The versions that stand whole in an answer that is still being written: `text` is the JSON so far, which holds them
 * as the items of "versions". One whose last brace has not come is not among them.
 */
export function saidSoFar(text: string): SaidVersion[] {
  const key = /"versions"\s*:\s*\[/.exec(text);
  if (!key) return [];
  const found: SaidVersion[] = [];
  let depth = 0;
  let start = -1;
  let quoted = false;
  for (let at = key.index + key[0].length; at < text.length && found.length < MAX_SAID; at++) {
    const char = text[at];
    if (quoted) {
      if (char === '\\') at++;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === '{') {
      if (depth++ === 0) start = at;
    } else if (char === '}') {
      if (--depth !== 0) continue;
      try {
        const version = saidVersion(JSON.parse(text.slice(start, at + 1)));
        if (version) found.push(version);
        else break;
      } catch {
        break;
      }
    } else if (char === ']' && depth === 0) break;
  }
  return found;
}
