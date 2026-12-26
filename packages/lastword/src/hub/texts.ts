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
    if (!edits.length) return refused;
    this.index.refresh(true);
    let around: ProjectIndex[] | undefined;
    // All are placed before any is written: a write moves what the page's stamps name.
    const placed = edits.map((edit) => ({ edit, place: placeFor(this.index, edit, () => (around ??= this.packagesAround()), stampsFrom) }));
    // The last place in a file goes first, so that the places before it stay where they are.
    const start = ({ place }: (typeof placed)[number]): number => ('why' in place ? -1 : place.source.start);
    placed.sort((a, b) => start(b) - start(a));
    const changes = new Map<string, FileChange>();
    const written: Edit[] = [];
    for (const { edit, place } of placed) {
      const done = this.writeOne(edit, place);
      if (!done.written) {
        refused.set(edit, done.why);
        continue;
      }
      written.push(edit);
      const { file, from, to } = done.change;
      changes.set(file, { file, from: changes.get(file)?.from ?? from, to });
      this.wrote.set(edit.id, `${file}, line ${done.line}`);
      this.counts.delete(edit.id);
      Object.assign(edit, {
        status: 'landed', confirmedBy: 'source', direct: true, notWritten: undefined, result: undefined, previous: undefined, updatedAt: Date.now(),
      } satisfies Partial<Edit>);
    }
    if (changes.size) {
      // The dev server first: the person waits for the page.
      const number = this.devServers.wrote([...changes.keys()].map((file) => ({ file })));
      for (const edit of written) edit.code = number;
      this.index.reread([...changes.keys()]);
      this.edits.carry([...changes.values()]);
    }
    return refused;
  }

  /** Undoes what was written for an edit that the page never showed, before an agent looks for the right place. */
  takeBack(edit: Edit): void {
    const place = this.wrote.get(edit.id) ?? 'the code';
    this.wrote.delete(edit.id);
    this.index.refresh(true);
    const reverse = { ...edit, before: edit.after, after: edit.before };
    const back = this.writeOne(reverse, placeFor(this.index, reverse));
    if (back.written) {
      edit.code = this.devServers.wrote([{ file: back.change.file }]);
      this.index.reread([back.change.file]);
      this.edits.carry([back.change]);
    }
    edit.result = back.written
      ? `Last Word wrote this into ${place} by itself, but the page did not change, so that was put back. The page gets this text from somewhere else.`
      : `Last Word wrote this into ${place} by itself, but the page did not change. The new text is still there, and the page gets its text from somewhere else.`;
  }

  private writeOne(edit: Edit, place: Place | { why: TextReason }): Written {
    if ('why' in place) return { written: false, why: place.why };
    // A file that holds a version of a note stays as the version left it, or the version could not come out again.
    const held = this.edits.all().some(({ id, versions }) => {
      const number = versions?.live ?? versions?.waiting;
      return number && this.ledger.version(id, number)?.wrote.files.some((one) => one.file === place.source.file);
    });
    if (held) return { written: false, why: 'holds-version' };
    this.ledger.settle(place.source.file);
    const done = writeDirect(this.index.root, edit, place);
    if (done.written) this.ledger.retyped(done.change, done.words);
    return done;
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
