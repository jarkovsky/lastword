import { normalizeText } from '../core/ast.js';
import { foldTypography } from '../core/markdown.js';
import { linkedPackages } from '../core/packages.js';
import { ProjectIndex } from '../core/project.js';
import type { Edit } from '../shared/protocol.js';
import type { TextReason } from '../shared/why.js';
import type { FileChange } from './carry.js';
import type { DevServers } from './devservers.js';
import { NOT_THE_SOURCE, type Place, type Written, placeFor, writeDirect } from './direct.js';
import { type Edits, inCode } from './edits.js';
import type { Ledger } from './ledger.js';
import type { Trial } from './trial.js';

/** A text, and where it goes. */
interface Placed {
  edit: Edit;
  place: Place | { why: TextReason };
}

/** Retyped texts: those Last Word writes into the code itself, and how the code and the page show that a text has landed. */
export class Texts {
  /** What the local packages this project uses hold, by their folder. */
  private readonly packages = new Map<string, ProjectIndex>();
  /** How many places in the code held an edit's old and new words when an agent was given it. */
  private readonly counts = new Map<string, { before: number; after: number }>();
  /** Where each text was written that Last Word put into the code itself. */
  private readonly wrote = new Map<string, string>();

  constructor(
    private readonly edits: Edits,
    private readonly index: ProjectIndex,
    private readonly ledger: Ledger,
    private readonly trial: Trial,
    private readonly devServers: DevServers,
  ) {
    edits.on('drop', (edit) => {
      this.counts.delete(edit.id);
      this.wrote.delete(edit.id);
    });
    for (const edit of edits.all()) if (edit.status === 'sent') this.expect(edit);
  }

  /**
   * Writes each text whose place in the code is certain, and gives back the others with why. `stampsFrom` is when the
   * page's stamps last named the code, for an edit that puts another back.
   */
  write(edits: Edit[], stampsFrom?: number): Map<Edit, TextReason> {
    const refused = new Map<Edit, TextReason>();
    for (const [edit, done] of this.put(edits, stampsFrom)) {
      if (!done.written) {
        refused.set(edit, done.why);
        continue;
      }
      this.wrote.set(edit.id, `${done.change.file}, line ${done.line}`);
      this.counts.delete(edit.id);
      Object.assign(edit, {
        status: 'landed', confirmedBy: 'source', direct: true, notWritten: undefined, result: undefined, previous: undefined, updatedAt: Date.now(),
      } satisfies Partial<Edit>);
    }
    return refused;
  }

  /** Undoes what was written for an edit that the page never showed, before an agent looks for the right place. */
  takeBack(edit: Edit): void {
    const place = this.wrote.get(edit.id) ?? 'the code';
    this.wrote.delete(edit.id);
    const reverse = { ...edit, before: edit.after, after: edit.before };
    const back = this.put([reverse], undefined, () => []).get(reverse)!;
    edit.code = reverse.code;
    edit.result = back.written
      ? `Last Word wrote this into ${place} by itself, but the page did not change, so that was put back. The page gets this text from somewhere else.`
      : `Last Word wrote this into ${place} by itself, but the page did not change. The new text is still there, and the page gets its text from somewhere else.`;
  }

  /** Writes each text that has a certain place, and says what became of each. */
  private put(edits: Edit[], stampsFrom?: number, packages = this.packagesOnce()): Map<Edit, Written> {
    const done = new Map<Edit, Written>();
    if (!edits.length) return done;
    this.index.refresh(true);
    // All are placed before any is written: a write moves what the page's stamps name.
    const placed = edits.map((edit): Placed => {
      const { gone } = edit.target;
      return { edit, place: gone ? { why: this.trial.live() ? 'holds-version' : 'version-gone' } : placeFor(this.index, edit, packages, stampsFrom) };
    });
    const under = (place: Placed['place']): place is Place => !('why' in place) && this.trial.holds(place.source.file);
    this.writeAll(placed.filter(({ place }) => !under(place)), done);
    // The page shows the version that is in the code, and the words are to outlast it: they go where they stand without it.
    const held = placed.flatMap(({ edit, place }) => (under(place) ? [{ edit, source: place.source, as: this.trial.without(edit), start: this.trial.textWithout(place.source) }] : []));
    if (!held.length) return done;
    this.trial.aside((without) => {
      const again = held.map(({ edit, source, as, start }): Placed => {
        const place = without && as ? placeFor(this.index, as, packages, Infinity) : null;
        // The same words may stand somewhere else then. Those not written in the element itself have to be the very ones it showed.
        const own = place && !('why' in place) && !place.guessed && !place.fromStamps;
        const same = place && !('why' in place) && place.source.file === source.file && place.source.start === start;
        return { edit, place: own || same ? place : { why: 'holds-version' } };
      });
      this.writeAll(again, done);
    }, held.map((one) => one.source.file));
    return done;
  }

  private writeAll(placed: Placed[], done: Map<Edit, Written>): void {
    // The last place in a file goes first, so that the places before it stay where they are.
    const start = ({ place }: Placed): number => ('why' in place ? -1 : place.source.start);
    const changes = new Map<string, FileChange>();
    const written: Edit[] = [];
    for (const { edit, place } of placed.sort((a, b) => start(b) - start(a))) {
      const one = this.writeOne(edit, place);
      done.set(edit, one);
      if (!one.written) continue;
      written.push(edit);
      const { file, from, to } = one.change;
      changes.set(file, { file, from: changes.get(file)?.from ?? from, to });
    }
    if (!changes.size) return;
    // The dev server first: the person waits for the page.
    const number = this.devServers.wrote([...changes.keys()].map((file) => ({ file })));
    for (const edit of written) edit.code = number;
    this.index.reread([...changes.keys()]);
    this.edits.carry([...changes.values()]);
  }

  private writeOne(edit: Edit, place: Placed['place']): Written {
    if ('why' in place) return { written: false, why: place.why };
    this.ledger.settle(place.source.file);
    const done = writeDirect(this.index.root, edit, place);
    if (done.written) this.ledger.retyped(done.change, done.words);
    return done;
  }

  /** Reads the local packages when they are first asked for, and once. */
  private packagesOnce(): () => ProjectIndex[] {
    let around: ProjectIndex[] | undefined;
    return () => (around ??= this.packagesAround());
  }

  /** The local packages the project uses, as they are now. */
  private packagesAround(): ProjectIndex[] {
    const folders = linkedPackages(this.edits.root);
    for (const folder of this.packages.keys()) if (!folders.includes(folder)) this.packages.delete(folder);
    return folders.map((folder) => {
      const index = this.packages.get(folder) ?? new ProjectIndex(folder, NOT_THE_SOURCE);
      this.packages.set(folder, index);
      index.refresh(true);
      return index;
    });
  }

  /** An agent is to change this text: `landed` is told by how the code reads now. */
  expect(edit: Edit): void {
    if (edit.kind !== 'text') return;
    this.index.refresh();
    this.counts.set(edit.id, { before: this.index.count(edit.before), after: this.index.count(edit.after) });
  }

  /** The edit is no longer with an agent. */
  settled(id: string): void {
    this.counts.delete(id);
  }

  /** Whether the code holds the new words more often than when an agent was given the text, and the old ones less often. */
  landed(edit: Edit): boolean {
    const then = this.counts.get(edit.id);
    return !!then && this.index.count(edit.after) > then.after && this.index.count(edit.before) < then.before;
  }

  /**
   * The page says what it shows for an edit once the code has changed. `unchanged` says the element is as it was,
   * whatever its words: a change of formatting reads the same before and after.
   */
  observe(id: string, shows: string, unchanged = false): void {
    const edit = this.edits.get(id);
    if (!edit || !inCode(edit)) return;
    // A Markdown renderer may curl the quotes it is given: the page then shows the new text in its own typography.
    const reads = (text: string): string => foldTypography(normalizeText(text));
    if (!unchanged && reads(shows) === reads(edit.after)) {
      if (edit.status === 'landed' && edit.confirmedBy === 'page') return;
      edit.status = 'landed';
      edit.confirmedBy = 'page';
    } else if (edit.status === 'working') {
      return;
    } else {
      edit.status = 'mismatch';
      const done = edit.direct ? 'This was written into the code' : 'The agent reported this as done';
      const same = unchanged || normalizeText(shows) === normalizeText(edit.before);
      edit.result = same ? `${done}, but the page did not change.` : `${done}, but the page shows "${shows}".`;
    }
    edit.updatedAt = Date.now();
    this.edits.changed();
  }
}
