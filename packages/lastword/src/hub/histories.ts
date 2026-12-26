import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { BackReason, Refusal } from '../shared/why.js';
import { type History, type Step, isRetyped, without } from './apart.js';
import { replaceFile } from './files.js';
import type { FileTurn } from './record.js';
import { secretLike } from './secrets.js';

/** A file as it is without a note's changes. */
export interface Rest {
  file: string;
  /** What it holds now. */
  now: string | null;
  history: History;
  /** Whether something else was changed in it since the note, which stays. */
  others: boolean;
}

/** What a file holds after its last change. */
export const heldBy = ({ before, steps }: History): string | null => (steps.length ? steps[steps.length - 1].after : before);

/**
 * What was made of each file since the oldest change that can still be turned down, one change after another, whoever
 * made it: that is what tells the changes of one note from all others. Saved at once, a file for each file in
 * `.lastword/files`.
 */
export class Histories {
  private readonly dir: string;
  private readonly files = new Map<string, History>();
  /** How large each history is. */
  private readonly sizes = new Map<string, number>();
  private count = 0;

  constructor(root: string) {
    this.dir = join(root, '.lastword', 'files');
    this.load();
  }

  /** How much is kept, in all. */
  get size(): number {
    return [...this.sizes.values()].reduce((sum, one) => sum + one, 0);
  }

  /** Whether there is a change that can be turned down. Without one, it does not matter what else is changed. */
  get open(): boolean {
    return this.oldest() !== undefined;
  }

  has(file: string): boolean {
    return this.files.has(file);
  }

  /** What a file holds by its history. */
  held(file: string): string | null | undefined {
    const history = this.files.get(file);
    return history && heldBy(history);
  }

  /** The files that were changed for a note, in the order they were. */
  of(note: string): string[] {
    const first = ({ steps }: History): number => steps.find((step) => step.note === note)?.nth ?? 0;
    return [...this.files].filter(([, history]) => first(history)).sort(([, a], [, b]) => first(a) - first(b)).map(([file]) => file);
  }

  /** Which file each change was in that was made for a note. */
  changesOf(note: string): string[] {
    return [...this.files].flatMap(([file, { steps }]) => steps.flatMap((step) => (step.note === note ? file : [])));
  }

  /** The notes that something was changed for in a folder. */
  notesIn(dir: string): string[] {
    const steps = [...this.files].flatMap(([file, history]) => (file.startsWith(`${dir}/`) ? history.steps : []));
    return [...new Set(steps.map((step) => step.note).filter(Boolean))];
  }

  /** Adds a change that was made for a note, or, with no note, for something that is never given back. */
  add(note: string, { file, before, after, calls }: FileTurn): void {
    if (before === after || (!note && !this.open)) return;
    this.see(file, before);
    const { before: first, steps } = this.files.get(file) ?? { before, steps: [] };
    const last = steps.at(-1);
    // Texts retyped one after another are one change, or each would be kept with a copy of the whole file.
    const more = last && calls && isRetyped(last) && isRetyped({ note, calls }) && last.nth > this.newest();
    this.keep(file, {
      before: first,
      steps: more ? [...steps.slice(0, -1), { ...last, after, calls: [...last.calls!, ...calls] }] : [...steps, { nth: this.count + 1, note, after, ...(calls ? { calls } : {}) }],
    });
  }

  /** What a file holds now. When that is not what its history says, someone else changed it. */
  see(file: string, now: string | null): void {
    const history = this.files.get(file);
    if (history && heldBy(history) !== now) this.keep(file, this.found(history, now));
  }

  private found({ before, steps }: History, now: string | null): History {
    return { before, steps: [...steps, { nth: this.count + 1, note: '', after: now }] };
  }

  /**
   * The files that were changed for a note as they are without that, or why there is no telling. `held` says what they
   * hold now. That is not put on record here: what looks like a change by someone else may be the agent's, which has
   * not said so yet.
   */
  without(note: string, held = new Map<string, string | null>()): Rest[] | { why: Refusal<BackReason> } {
    const rest: Rest[] = [];
    for (const file of this.of(note)) {
      const known = this.files.get(file)!;
      const now = held.has(file) ? held.get(file)! : heldBy(known);
      const out = without(known, note);
      // Out of the file already, as when the hub was killed just after it wrote that: there is nothing to tell apart.
      const gone = !('why' in out) && heldBy(out) === now;
      const left = gone || now === heldBy(known) ? out : without(this.found(known, now), note);
      if ('why' in left) return { why: { code: left.why, file } };
      const others = left.steps.length > known.steps.findIndex((step) => step.note === note);
      rest.push({ file, now, history: left, others });
    }
    return rest;
  }

  /** What each file that is followed held just before the first change that was made for a note. */
  before(note: string): { file: string; before: string | null }[] {
    const first = Math.min(...this.steps().flatMap((step) => (step.note === note ? step.nth : [])));
    return [...this.files].map(([file, history]) => ({ file, before: heldBy({ before: history.before, steps: history.steps.filter((step) => step.nth < first) }) }));
  }

  /** The files hold what these say, without the changes for the note. */
  tookOut(rest: Rest[]): void {
    for (const { file, history } of rest) this.keep(file, history);
    this.fold();
  }

  /** What was changed for a note is not given back any more: it stays, for what others were made on top of it. */
  forget(note: string): void {
    for (const file of this.of(note)) {
      const { before, steps } = this.files.get(file)!;
      this.keep(file, { before, steps: steps.map((step) => (step.note === note ? { ...step, note: '' } : step)) });
    }
    this.fold();
  }

  /** Lets go of the changes of every other note: nothing else of it is kept, so it cannot be turned down. */
  keepOnly(known: (note: string) => boolean): void {
    for (const note of new Set(this.steps().map((step) => step.note))) if (note && !known(note)) this.forget(note);
  }

  /** There is no room for a note's changes. A file that no other note changed is not followed any more. */
  letGo(note: string): void {
    const files = this.of(note);
    this.forget(note);
    for (const file of files) {
      const history = this.files.get(file);
      if (history && !history.steps.some((step) => step.note)) this.keep(file, { before: heldBy(history), steps: [] });
    }
  }

  private steps(): Step[] {
    return [...this.files.values()].flatMap((history) => history.steps);
  }

  private oldest(): number | undefined {
    const open = this.ofNotes();
    return open.length ? Math.min(...open) : undefined;
  }

  private newest(): number {
    return Math.max(...this.ofNotes());
  }

  /** The changes that can still be turned down. */
  private ofNotes(): number[] {
    return this.steps().flatMap((step) => (step.note ? step.nth : []));
  }

  /** Lets go of what was made before every change that can still be turned down. */
  private fold(): void {
    const oldest = this.oldest() ?? Infinity;
    for (const [file, history] of [...this.files]) {
      const steps = history.steps.filter((step) => step.nth >= oldest);
      if (steps.length === history.steps.length && steps.length) continue;
      const gone = history.steps.slice(0, history.steps.length - steps.length);
      this.keep(file, { before: heldBy({ before: history.before, steps: gone }), steps });
    }
  }

  // ---- On disk ----

  private keep(file: string, history: History): void {
    this.count = Math.max(this.count, ...history.steps.map((step) => step.nth));
    const path = join(this.dir, `${createHash('sha256').update(file).digest('hex').slice(0, 32)}.json`);
    const text = JSON.stringify({ file, ...history });
    if (history.steps.length) {
      this.files.set(file, history);
      this.sizes.set(file, text.length);
    } else {
      this.files.delete(file);
      this.sizes.delete(file);
    }
    try {
      if (!history.steps.length) return rmSync(path, { force: true });
      mkdirSync(this.dir, { recursive: true });
      replaceFile(path, text);
    } catch {
      // The project folder may be read-only: the history lives as long as the hub.
    }
  }

  private load(): void {
    let names: string[] = [];
    try {
      names = readdirSync(this.dir);
    } catch {
      // Nothing kept yet.
    }
    for (const name of names) {
      const path = join(this.dir, name);
      const found = readHistory(path);
      if (!found) {
        rmSync(path, { force: true });
        continue;
      }
      const { file, before, steps } = found;
      this.files.set(file, { before, steps });
      this.sizes.set(file, readFileSync(path).length);
      this.count = Math.max(this.count, ...steps.map((step) => step.nth));
    }
  }
}

/** What a file of `.lastword/files` holds, or null when it does not read as such. */
function readHistory(path: string): (History & { file: string }) | null {
  try {
    const { file, before, steps } = JSON.parse(readFileSync(path, 'utf8')) as History & { file: string };
    const state = (text: unknown): boolean => text === null || typeof text === 'string';
    const sound = steps.every(({ nth, note, after, calls }) => Number.isInteger(nth) && typeof note === 'string' && state(after) && (calls === undefined || Array.isArray(calls)));
    return typeof file === 'string' && !secretLike(file) && state(before) && steps.length && sound ? { file, before, steps } : null;
  } catch {
    return null;
  }
}
