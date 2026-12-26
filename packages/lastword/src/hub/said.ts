import type { Change, SaidVersion } from '../shared/protocol.js';
import { bytesAt, statOf } from './files.js';
import { fromRoot, placeIn, plainPath, realPath, safeName } from './paths.js';
import { type FileTurn, type Wrote, incomplete } from './record.js';
import { secretLike } from './secrets.js';

/**
 * A version of a note is said, not built: an agent names the changes that make it, and changes no file. The hub
 * works them out here, on the files as they are, into whole files it can put in the code and take out again.
 */

/** How many files a version may change, how long its line may be, and how many versions an answer may hold. */
const MAX_FILES = 20;
const MAX_SAYS = 160;
const MAX_SAID = 8;

/**
 * What a version's changes make of the project's files: each file whole, before and after. Nothing is written.
 * A change that does not fit the code exactly gives a record that says why, and that is never written from.
 *
 * `under` is the version of the same note that the code holds now, if one is in. Every version is made from the code
 * without any of them, so its files are taken as they were before it, and the folders it made as not there.
 */
export function filesOf(rootGiven: string, changes: Change[], under?: Wrote): Wrote {
  const root = realPath(rootGiven);
  if (root === null) return incomplete('not-allowed', '.');
  const at = placeIn(root);
  const files = new Map<string, FileTurn>();
  const held = new Map(under?.files.map((turn) => [turn.file, turn]));
  const first = (file: string): FileTurn | null => {
    const now = asItIs(file, at(file));
    const live = held.get(file);
    if (!live || !now) return now;
    // Changed since the version was put in: what was under it is not known any more.
    return now.before === live.after ? { file, before: live.before, after: live.before } : null;
  };
  for (const change of changes) {
    const file = fromRoot(root, change.file);
    if (file === null || !safeName(file) || !plainPath(root, file)) return incomplete('not-allowed', change.file);
    if (secretLike(file)) return incomplete('secret', file);
    const turn = files.get(file) ?? first(file);
    if (!turn) return incomplete('not-kept', file);
    files.set(file, turn);
    if (change.from === '') {
      // A new file, and only that: one that is there is changed by what it holds.
      if (turn.after !== null) return incomplete('in-the-way', file);
      turn.after = change.to;
    } else {
      if (turn.after === null || turn.after.split(change.from).length !== 2) return incomplete('does-not-fit', file);
      turn.after = turn.after.replace(change.from, () => change.to);
    }
  }
  const changed = [...files.values()].filter((turn) => turn.before !== turn.after);
  if (!changed.length) return incomplete('no-changes');
  if (changed.length > MAX_FILES) return incomplete('too-much');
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

/** A file as it is now, when it is text or not there. */
function asItIs(file: string, path: string): FileTurn | null {
  const bytes = bytesAt(path);
  if (bytes === undefined) return null;
  const text = bytes?.toString('utf8') ?? null;
  return bytes && !Buffer.from(text!).equals(bytes) ? null : { file, before: text, after: text };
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
