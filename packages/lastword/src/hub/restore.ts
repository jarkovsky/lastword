import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmdirSync, unlinkSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import type { BackReason, Refusal } from '../shared/why.js';
import type { FileChange } from './carry.js';
import { beside, bytesAt, holds, isBeside, keepAside, putNew, removeFile, replaceFile, statOf, writeAside } from './files.js';
import { placeIn, plainPath, realPath, safeName } from './paths.js';
import type { FileTurn, Wrote } from './record.js';
import { secretLike } from './secrets.js';

/**
 * Moves files of the project from one recorded state to another: all of them, byte for byte, or none. Besides
 * `direct.ts`, which writes a retyped text, nothing else in the package writes a source file.
 */

/** What is written: each file from the state it must be in now to the one it is to be in. */
export interface Plan {
  changes: FileChange[];
  /** Folders to make before the files, outermost first. */
  make: string[];
  /** Folders to take away after the files, when nothing is left in them, innermost first. */
  clear: string[];
}

export type Refused = { ok: false; why: Refusal<BackReason> };
export type Restored = { ok: true; files: string[] } | Refused;

const refused = (code: BackReason, file?: string): Refused => ({ ok: false, why: { code, ...(file === undefined ? {} : { file }) } });

/** What takes the files from how the last of these runs left them to how the first found them. */
export function planBack(turns: Wrote[]): Plan | Refused {
  if (!turns.length) return refused('no-record');
  const missing = turns.find((turn) => turn.incomplete);
  if (missing) return { ok: false, why: missing.incomplete! };
  const states = new Map<string, FileChange>();
  for (const { file, before, after } of turns.flatMap((turn) => turn.files)) {
    const last = states.get(file);
    if (last && last.from !== before) return refused('changed-between', file);
    states.set(file, { file, from: after, to: last ? last.to : before });
  }
  const clear = [...new Set(turns.flatMap((turn) => turn.dirs ?? []))].sort((a, b) => b.split('/').length - a.split('/').length);
  return { changes: [...states.values()], make: [], clear };
}

/** What takes the files from how a run found them to how it left them. */
export function planAgain(turn: Wrote): Plan | Refused {
  if (turn.incomplete) return { ok: false, why: turn.incomplete };
  return { changes: turn.files.map(({ file, before, after }) => ({ file, from: before, to: after })), make: turn.dirs ?? [], clear: [] };
}

/**
 * What takes the files from one version of a note to another, in one write: nothing of the original is on the page
 * in between. Either may be left out, for the code as it was before the note.
 */
export function planSwap(out?: Wrote, into?: Wrote): Plan | Refused {
  const missing = [out, into].find((turn) => turn?.incomplete);
  if (missing) return { ok: false, why: missing.incomplete! };
  const states = new Map<string, FileChange>();
  for (const { file, before, after } of out?.files ?? []) states.set(file, { file, from: after, to: before });
  for (const { file, before, after } of into?.files ?? []) {
    const leaving = states.get(file);
    // Both were made from the same code, or they do not follow one another.
    if (leaving && leaving.to !== before) return refused('changed-between', file);
    states.set(file, { file, from: leaving ? leaving.from : before, to: after });
  }
  const make = into?.dirs ?? [];
  const clear = (out?.dirs ?? []).filter((dir) => !make.includes(dir)).sort((a, b) => b.split('/').length - a.split('/').length);
  return { changes: [...states.values()], make, clear };
}

/**
 * What is still in the code of what a run wrote: each file that holds it exactly. A file that is as it was before the
 * run is back already, as after a `git checkout`. One that is neither was changed since, and then nothing is certain.
 */
export function stillIn(rootGiven: string, turn: Wrote): Wrote | Refused {
  if (turn.incomplete) return { ok: false, why: turn.incomplete };
  const root = realPath(rootGiven);
  if (root === null) return refused('not-allowed', '.');
  const files: FileTurn[] = [];
  for (const one of turn.files) {
    const now = nowAt(root, one.file);
    if (holds(now, one.after)) files.push(one);
    else if (!holds(now, one.before)) return refused('changed-since', one.file);
  }
  return { ...turn, files };
}

/** What a plan has left to do: a file that is already as it is to be, as after a `git checkout`, needs nothing. */
export function toDo(rootGiven: string, plan: Plan): Plan {
  const root = realPath(rootGiven);
  return root === null ? plan : { ...plan, changes: plan.changes.filter(({ file, to }) => !holds(nowAt(root, file), to)) };
}

const nowAt = (root: string, file: string): ReturnType<typeof bytesAt> | undefined => (safeName(file) && plainPath(root, file) ? bytesAt(placeIn(root)(file)) : undefined);

/** For tests: called where another program may save a file in the middle of a write. */
export interface Meanwhile {
  /** Just before a file is replaced. */
  replacing?(file: string): void;
  /** After every file was replaced, before they are read back. */
  readingBack?(): void;
}

/** Writes a plan into the project, when every file is as the plan says it is now. */
export function writePlan(rootGiven: string, plan: Plan | Refused, meanwhile: Meanwhile = {}): Restored {
  if ('why' in plan) return plan;
  const changes = plan.changes.filter((change) => change.from !== change.to);
  const root = realPath(rootGiven);
  if (root === null) return refused('write-failed', '.');
  const at = placeIn(root);
  recover(root);
  if (statOf(journalOf(root))) return refused('cut-short');

  for (const change of changes) {
    const why = refusalOf(root, change);
    if (why) return why;
  }
  const folder = [...plan.make, ...plan.clear].find((dir) => !safeName(dir) || !plainPath(root, dir, true));
  if (folder !== undefined) return refused('not-allowed', folder);

  const items = changes.map((change) => {
    const target = at(change.file);
    return { ...change, target, temp: change.to === null ? null : beside(target), backup: change.from === null ? null : beside(target) };
  });
  const journal: Journal = {
    items: items.map(({ file, temp, backup, from, to }) => ({ file, temp, backup, from: hashOf(from), to: hashOf(to) })),
    dirs: plan.make.map(at).filter((path) => !statOf(path)),
    clear: plan.clear.map(at),
  };
  try {
    mkdirSync(dirname(journalOf(root)), { recursive: true });
    replaceFile(journalOf(root), JSON.stringify(journal));
  } catch {
    return refused('write-failed', '.lastword/writing.json');
  }
  const fail = ({ why }: Refused, keep?: string): Refused => {
    const { left } = undo(root, journal, keep);
    if (!left.length) removeFile(journalOf(root));
    return { ok: false, why: left.length ? { ...why, left } : why };
  };

  let writing = '.';
  try {
    for (const path of journal.dirs) mkdirSync(path);
    // Everything new is written beside its file before any file changes: a disk that is full stops it here.
    for (const { file, target, temp, to } of items) {
      writing = file;
      if (temp && to !== null) writeAside(temp, target, to);
    }
  } catch {
    return fail(refused('write-failed', writing));
  }

  for (const item of items) {
    meanwhile.replacing?.(item.file);
    // Checked once more: someone may have saved it a moment ago.
    const why = refusalOf(root, item);
    if (why) return fail(why);
    try {
      swap(item);
    } catch {
      return fail(refused('write-failed', item.file));
    }
  }

  meanwhile.readingBack?.();
  // A file that does not read as written was saved by someone else just now: it keeps what they saved.
  const other = items.find(({ target, to }) => !holds(bytesAt(target), to));
  if (other) return fail(refused('not-read-back', other.file), other.file);
  // From here on the write is done and is not undone. What is left beside the files goes, also when the hub is killed first.
  try {
    renameSync(journalOf(root), doneOf(root));
  } catch {
    return fail(refused('write-failed', '.lastword/written.json'));
  }
  tidy(root, journal);
  return { ok: true, files: changes.map((change) => change.file) };
}

/** Takes away what a write that is done leaves behind: what its files held before, and the folders it emptied. */
function tidy(root: string, { items, clear }: Journal): void {
  for (const { file, backup } of items) if (typeof file === 'string' && isBeside(backup, placeIn(root)(file))) removeFile(backup);
  for (const dir of clear) removeEmptyIn(root, dir);
  removeFile(doneOf(root));
}

/** Puts what lies beside a file in its place, and keeps what the file held beside it. */
function swap({ target, temp, backup }: { target: string; temp: string | null; backup: string | null }): void {
  if (temp && backup) keepAside(target, backup);
  if (!backup) putNew(temp!, target);
  else if (temp) renameSync(temp, target);
  else renameSync(target, backup);
}

/** Why a file cannot be written from the state the change starts from, or null when it can. */
function refusalOf(root: string, { file, from }: FileChange): Refused | null {
  if (secretLike(file)) return refused('secret', file);
  if (!safeName(file) || !plainPath(root, file)) return refused('not-allowed', file);
  const path = placeIn(root)(file);
  const now = bytesAt(path);
  if (holds(now, from)) return null;
  if (now === undefined && (statOf(path)?.nlink ?? 1) > 1) return refused('not-allowed', file);
  return refused(from === null ? 'in-the-way' : 'changed-since', file);
}

// ---- A write that did not get to its end ----

/** What a write is about to do, on disk while it does it. States are hashes; null is no file. */
interface Journal {
  items: { file: string; temp: string | null; backup: string | null; from: string | null; to: string | null }[];
  /** Folders it makes, outermost first. */
  dirs: string[];
  /** Folders it takes away once it is done, innermost first. */
  clear: string[];
}

const journalOf = (root: string): string => join(root, '.lastword', 'writing.json');
/** The journal of a write that is done, until nothing of it is left beside the files. */
const doneOf = (root: string): string => join(root, '.lastword', 'written.json');

function readJournal(path: string): Journal | null {
  try {
    const { items, dirs, clear = [] } = JSON.parse(readFileSync(path, 'utf8')) as Journal;
    if (Array.isArray(items) && Array.isArray(dirs) && Array.isArray(clear)) return { items, dirs, clear };
  } catch {
    // Not there, or not a journal.
  }
  removeFile(path);
  return null;
}

/** Undoes a write that a hub killed in its middle left half done, and gives the files that went back. */
export function recover(rootGiven: string): string[] {
  const root = realPath(rootGiven);
  if (root === null) return [];
  const done = readJournal(doneOf(root));
  if (done) tidy(root, done);
  const journal = readJournal(journalOf(root));
  if (!journal) return [];
  const { back, left } = undo(root, journal);
  // A journal that could not be undone in full stays, and nothing more is written until it is.
  if (!left.length) removeFile(journalOf(root));
  return back;
}

/**
 * Undoes what was done of a write, last first: a file goes back only while it holds exactly what was written.
 * `left` are the files that could not go back; `keep` is one that is left as it is.
 */
function undo(root: string, journal: Journal, keep?: string): { back: string[]; left: string[] } {
  const back: string[] = [];
  const left: string[] = [];
  for (const { file, temp, backup, from, to } of [...journal.items].reverse()) {
    if (typeof file !== 'string' || !safeName(file)) continue;
    const target = placeIn(root)(file);
    const now = hashOf(bytesAt(target, true));
    const held = isBeside(backup, target) && statOf(backup) ? backup : null;
    try {
      if (file === keep || now === from) {
        if (held) removeFile(held);
      } else if (from === null) {
        if (now === to) {
          unlinkSync(target);
          back.push(file);
        }
      } else if (held && now === to && hashOf(bytesAt(held, true)) === from) {
        renameSync(held, target);
        back.push(file);
      } else if (held) left.push(file);
    } catch {
      left.push(file);
    }
    if (isBeside(temp, target)) removeFile(temp);
  }
  for (const dir of [...journal.dirs].reverse()) removeEmptyIn(root, dir);
  return { back, left };
}

function removeEmptyIn(root: string, dir: unknown): void {
  if (typeof dir !== 'string' || relative(root, dir).startsWith('..')) return;
  try {
    rmdirSync(dir);
  } catch {
    // Not empty, or not there.
  }
}

function hashOf(state: string | Buffer | null | undefined): string | null {
  return state === null ? null : state === undefined ? 'other' : createHash('sha256').update(state).digest('hex');
}
