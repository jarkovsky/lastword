import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { MadeLog } from '../shared/protocol.js';
import { type Wrote, noSecrets } from './record.js';
import { savedRefusal } from '../shared/why.js';

/** What the hub keeps of one version of a note that its own agent built: what it wrote, whole, and what it replaced. */
export interface VersionKept {
  wrote: Wrote;
  /** What the agent replaced for it, for an agent that is to take it out when the hub cannot. */
  made?: MadeLog;
}

/**
 * What the hub's own agent wrote for each note, run by run, every file whole before and after, so that the hub
 * can put it back itself (`restore.ts`); and the same for each version of a note, by its number, what the build of
 * it wrote. Kept in the project's `.lastword/wrote`, one file for each note, written the moment it changes rather
 * than with the state, so that a hub stopped a moment later still has it. Never told to a page. It never holds the
 * whole of a file that may hold secrets (`secrets.ts`): a record that names one is kept as one that is not complete.
 * What the agent replaced in one is still kept with a version (`VersionKept.made`), as for any file.
 */
export class Records {
  private readonly dir: string;
  private readonly runs = new Map<string, Wrote[]>();
  /** By the version's number less one. */
  private readonly versions = new Map<string, (VersionKept | null)[]>();

  constructor(root: string) {
    this.dir = join(root, '.lastword', 'wrote');
  }

  /**
   * Reads what an earlier hub kept for the notes there are, and removes what it kept for any other. A record that an
   * earlier release of Last Word kept with a file that may hold secrets loses it here, on disk as well.
   */
  load(has: (id: string) => boolean): void {
    try {
      for (const name of readdirSync(this.dir)) {
        const id = name.replace(/\.json$/, '');
        const record = has(id) ? readRecord(join(this.dir, name)) : null;
        if (record) {
          const turns = record.turns.map(noSecrets);
          const versions = record.versions.map(keepable);
          if (turns.length) this.runs.set(id, turns);
          if (versions.length) this.versions.set(id, versions);
          if (turns.some((turn, index) => turn !== record.turns[index]) || versions.some((one, index) => one !== record.versions[index])) this.write(id);
        } else rmSync(join(this.dir, name), { force: true });
      }
    } catch {
      // Nothing kept yet.
    }
  }

  /** What was written for a note, run by run. */
  of(id: string): Wrote[] {
    return this.runs.get(id) ?? [];
  }

  set(id: string, runs: Wrote[]): void {
    this.runs.set(id, runs.map(noSecrets));
    this.write(id);
  }

  /** What was written for version `number` of a note. */
  version(id: string, number: number): VersionKept | null {
    return this.versions.get(id)?.[number - 1] ?? null;
  }

  setVersion(id: string, number: number, kept: VersionKept | null): void {
    const list = [...(this.versions.get(id) ?? [])];
    while (list.length < number - 1) list.push(null);
    list[number - 1] = keepable(kept);
    this.versions.set(id, list);
    this.write(id);
  }

  /** Lets go of what a note's versions wrote. `chosen`, what the version the person chose wrote, is the note's from now on. */
  endVersions(id: string, chosen?: Wrote): void {
    this.versions.delete(id);
    if (chosen) this.runs.set(id, [noSecrets(chosen)]);
    this.write(id);
  }

  forget(id: string): void {
    this.runs.delete(id);
    this.versions.delete(id);
    const file = this.file(id);
    if (file) rmSync(file, { force: true });
  }

  /** How large a note's record is, with `run` added to it, to keep it under its limit. */
  size(id: string, run: Wrote): number {
    return JSON.stringify([this.runs.get(id) ?? [], this.versions.get(id) ?? [], run]).length;
  }

  private file(id: string): string | null {
    return /^[\w-]{1,80}$/.test(id) ? join(this.dir, `${id}.json`) : null;
  }

  private write(id: string): void {
    const file = this.file(id);
    if (!file) return;
    const turns = this.runs.get(id) ?? [];
    const versions = this.versions.get(id) ?? [];
    if (!turns.length && !versions.length) {
      rmSync(file, { force: true });
      return;
    }
    try {
      mkdirSync(this.dir, { recursive: true });
      writeFileSync(`${file}.tmp`, JSON.stringify({ turns, versions }));
      renameSync(`${file}.tmp`, file);
    } catch {
      // The project folder may be read-only: the record lives as long as the hub.
    }
  }
}

/** The record of a version as it may be kept: the same, or, when it names a file that may hold secrets, without its files. */
function keepable(kept: VersionKept | null): VersionKept | null {
  if (!kept) return kept;
  const wrote = noSecrets(kept.wrote);
  return wrote === kept.wrote ? kept : { ...kept, wrote };
}

/**
 * What was kept of what the hub's own agent wrote for a note: its runs, and the builds of its versions. Null when the
 * file holds nothing that reads as such.
 */
function readRecord(file: string): { turns: Wrote[]; versions: (VersionKept | null)[] } | null {
  try {
    const { turns, versions = [] } = JSON.parse(readFileSync(file, 'utf8')) as { turns?: unknown; versions?: unknown };
    if (!Array.isArray(turns) || !Array.isArray(versions)) return null;
    const files = (turn: Wrote): boolean =>
      Array.isArray(turn.files) &&
      turn.files.every((one) => typeof one?.file === 'string' && (one.before === null || typeof one.before === 'string') && (one.after === null || typeof one.after === 'string'));
    const whole = (turn: Wrote): boolean =>
      !!turn && files(turn) && (turn.dirs === undefined || (Array.isArray(turn.dirs) && turn.dirs.every((dir) => typeof dir === 'string')));
    const made = (log: MadeLog | undefined): boolean => log === undefined || Array.isArray(log?.list);
    if (!(turns as Wrote[]).every(whole)) return null;
    if (!(versions as (VersionKept | null)[]).every((one) => one === null || (!!one && whole(one.wrote) && made(one.made)))) return null;
    for (const wrote of [...(turns as Wrote[]), ...(versions as (VersionKept | null)[]).flatMap((one) => one?.wrote ?? [])]) wrote.incomplete = savedRefusal(wrote.incomplete);
    return { turns: turns as Wrote[], versions: versions as (VersionKept | null)[] };
  } catch {
    return null;
  }
}
