import type { Edit } from '../shared/protocol.js';
import {
  UNSEEN_ATTR,
  caretOffsetIn,
  cleanHtml,
  copyOf,
  layoutOf,
  normalize,
  placeCaret,
  randomId,
  semanticize,
  wordsOf,
} from './dom.js';
import { type Preview, fillCopy, standDown, standIn } from './overlay.js';
import { type Atom, atomsOf, keepEdgeSpace, lockAtom, textChanges, unlock } from './retype.js';
import type { Session } from './session.js';
import { gaveUp, inHand } from './status.js';
import { type SetAside, putBack, setUnseenAside } from './unseen.js';

/** A block being retyped now. The person types into `clone`; `block` is hidden and untouched. */
export interface ActiveEdit extends Preview {
  /** Words hidden from the eye that are out of the copy while it is typed into (`unseen.ts`). */
  aside: SetAside[];
  /** What a new copy is compared with when it is done. Null for the copy of an edit that already exists. */
  start: Start | null;
  editId?: string;
}

/** A block as it was when the person began to retype it. */
interface Start {
  /** A second copy that is never shown or typed into: the block as it is in source. */
  pristine: HTMLElement;
  /** The block's runs of text. Null when they cannot be told apart in the copy, which then becomes a block edit. */
  runs: Atom[][] | null;
  shape: string;
}

/** Whether an edit can still be retyped or thrown away without asking the agent. */
const isReplaceable = (edit: Edit): boolean => edit.status === 'pending' || edit.status === 'sent' || gaveUp(edit);

/** Retyping the page. The person types into a copy next to the block, so the framework's own nodes never meet the browser's editing. */
export class Typing {
  active: ActiveEdit | null = null;

  constructor(private readonly session: Session) {}

  /** Whether an agent has an edit in hand that touches a block: it is not retyped until the agent is done. */
  isBusy(block: HTMLElement): boolean {
    const { edits, overlay } = this.session;
    return overlay.editsIn(block).some((id) => {
      const edit = edits.get(id);
      return !!edit && inHand(edit);
    });
  }

  begin(block: HTMLElement): ActiveEdit {
    const { overlay } = this.session;
    this.commit();
    overlay.tryOn(null);
    // A block that already shows a preview is edited further in that same copy.
    const existing = overlay.previewOf(block);
    if (existing) {
      const [editId, preview] = existing;
      preview.clone.contentEditable = 'true';
      return (this.active = { ...preview, editId, start: null, aside: setUnseenAside(preview.clone) });
    }

    const clone = copyOf(block);
    const pristine = clone.cloneNode(true) as HTMLElement;
    const layout = layoutOf(clone);
    const runs = atomsOf(layoutOf(block), layout, layoutOf(pristine), (node) => overlay.truthOf(node));
    standIn(block, clone);
    clone.contentEditable = 'true';
    clone.spellcheck = false;
    // Hidden words are told by how the copy is styled, once it is in the page.
    this.active = { block, clone, start: { pristine, runs, shape: layout.shape }, aside: setUnseenAside(clone) };
    void this.lockData(this.active, runs ?? []);
    return this.active;
  }

  /** Makes the data inside the copy impossible to type into. */
  private async lockData(active: ActiveEdit, runs: Atom[][]): Promise<void> {
    const atoms = runs.flat().filter((atom) => normalize(atom.truth));
    const resolutions = await this.session.sources.resolve(atoms.map((atom) => atom.original));
    if (this.active !== active) return;
    const caret = caretOffsetIn(active.clone);
    let locked = false;
    for (const atom of atoms) {
      const resolution = resolutions.get(atom.original);
      if (resolution && atom.copy?.isConnected && lockAtom(atom, resolution)) locked = true;
    }
    if (!locked) return;
    if (caret !== null) placeCaret(active.clone, caret);
    this.session.hooks.changed();
  }

  /** Ends the typing and leaves everything as it was before it. */
  cancel(): void {
    const { active } = this;
    if (!active) return;
    this.active = null;
    putBack(active.aside);
    if (active.editId) {
      const edit = this.session.edits.get(active.editId);
      if (edit?.afterHtml) fillCopy(active.clone, edit.afterHtml);
      active.clone.contentEditable = 'false';
    } else {
      standDown(active.block, active.clone);
    }
    this.session.refresh();
  }

  /** Ends the typing and turns what changed into edits. */
  commit(): void {
    const { active } = this;
    if (!active) return;
    this.active = null;
    const { clone, start } = active;
    putBack(active.aside);
    semanticize(clone);
    if (start) this.commitNew(active, start);
    else this.commitAgain(active);
    this.session.refresh();
  }

  private commitNew({ block, clone }: ActiveEdit, start: Start): void {
    // A line break cannot be typed here. One the block did not have is what the browser holds the caret with in an emptied text.
    if (!start.pristine.querySelector('br')) for (const br of clone.querySelectorAll('br')) br.remove();
    const layout = layoutOf(clone);
    const changes = layout.shape === start.shape ? textChanges(start.runs, layout) : null;
    if (!changes) return this.commitBlock(block, clone, cleanHtml(start.pristine));
    // The structure is unchanged: each retyped text becomes its own edit.
    standDown(block, clone);
    for (const { atom, after } of changes) this.retype(atom.original, after);
  }

  /** The structure changed: the whole block becomes one edit, shown by the copy. */
  private commitBlock(block: HTMLElement, clone: HTMLElement, beforeHtml: string): void {
    const { edits, finder, hooks, overlay, page } = this.session;
    const afterHtml = cleanHtml(clone);
    const before = normalize(overlay.wordsOf(block));
    const seen = wordsOf(clone, undefined, (element) => element.hasAttribute(UNSEEN_ATTR));
    if (afterHtml === beforeHtml) return standDown(block, clone);
    if (!normalize(seen) && before) {
      // Taking an element out is not a change of words: that is what a note is for.
      standDown(block, clone);
      return hooks.notify('Nothing was changed. To have this removed, pin a note to it.');
    }
    this.dropTextEditsIn(block);
    unlock(clone);
    clone.contentEditable = 'false';
    const after = normalize(wordsOf(clone));
    const edit: Edit = { ...newEdit(), kind: 'block', page, target: finder.targetOf(block), before, after, beforeHtml, afterHtml };
    overlay.previews.set(edit.id, { block, clone });
    edits.put(edit);
    edits.save(edit);
  }

  /** The copy belonged to an edit that already exists: that edit is updated. */
  private commitAgain({ clone, editId = '' }: ActiveEdit): void {
    const { edits } = this.session;
    const edit = edits.get(editId);
    clone.contentEditable = 'false';
    if (!edit) return;
    const afterHtml = cleanHtml(clone);
    const after = normalize(wordsOf(clone));
    if (!after || afterHtml === edit.beforeHtml) return this.session.discard(edit.id);
    if (afterHtml === edit.afterHtml) return;
    const updated: Edit = { ...edit, after, afterHtml, status: 'pending', result: undefined, updatedAt: Date.now() };
    edits.put(updated);
    edits.save(updated);
  }

  /** Replaces the words of one text with a suggestion, as an edit waiting to be sent. */
  replace(node: Text, words: string): void {
    this.session.overlay.tryOn(null);
    if (!node.isConnected) return;
    this.retype(node, words);
    this.session.refresh();
  }

  /** Records that one text should read differently, and shows it wherever that text appears. */
  private retype(node: Text, typed: string): void {
    const { edits, finder, overlay, page, sources } = this.session;
    const parent = node.parentElement;
    if (!parent) return;
    const shown = edits.get(overlay.editOn(node) ?? '');
    // One that is in the code already is not to be changed or taken back: its words are the code's, though the framework may not have drawn them yet.
    const landed = shown?.status === 'landed';
    if (landed) overlay.release(shown.id, false);
    const previous = landed ? undefined : shown;
    const truth = overlay.truthOf(node);
    if (normalize(typed) === normalize(truth)) {
      // Typed back to what the code says: there is nothing left to change.
      if (previous) this.session.discard(previous.id);
      return;
    }
    // A new edit replaces an earlier one on the same text that did not work out.
    for (const other of this.session.pageEdits()) {
      if (other.kind === 'text' && gaveUp(other) && finder.locate(other).includes(node)) this.session.discard(other.id);
    }

    const reused = previous && isReplaceable(previous) ? { id: previous.id, createdAt: previous.createdAt } : null;
    if (previous && !reused) overlay.release(previous.id, true);
    const resolution = sources.known(node);
    const edit: Edit = {
      ...newEdit(),
      ...reused,
      kind: 'text',
      page,
      target: finder.targetOf(parent),
      before: truth,
      after: keepEdgeSpace(truth, typed),
      resolution: resolution?.kind === 'data' ? undefined : resolution,
    };
    edits.put(edit);
    overlay.retype(node, edit);
    this.spread(edit);
    edits.track(this.finish(edit, node));
  }

  /** Finds out where a retyped text comes from, and what else on the page does, before the edit is saved. */
  private async finish(edit: Edit, node: Text): Promise<void> {
    const { edits, mirrors, sources } = this.session;
    if (!edit.resolution) {
      const resolution = (await sources.resolve([node])).get(node);
      if (resolution?.kind !== 'data') edit.resolution = resolution;
    }
    await mirrors.look([edit], true);
    if (edits.get(edit.id) !== edit) return;
    this.spread(edit);
    edits.save(edit);
    this.session.hooks.changed();
  }

  /** Shows an edit in every place fed by the same source, and counts the others. */
  private spread(edit: Edit): void {
    const { finder, overlay } = this.session;
    edit.reach = Math.max(0, overlay.show(edit, finder.locate(edit)) - 1);
  }

  /** Throws away text edits that show nowhere but inside a block that is being replaced. */
  private dropTextEditsIn(block: HTMLElement): void {
    const { edits, overlay } = this.session;
    for (const id of overlay.editsIn(block)) {
      const edit = edits.get(id);
      if (edit && isReplaceable(edit) && overlay.textsOf(id).every((node) => block.contains(node))) this.session.discard(id);
    }
  }
}

/** What every new edit starts with. */
export function newEdit(): Pick<Edit, 'id' | 'reach' | 'status' | 'createdAt' | 'updatedAt'> {
  const now = Date.now();
  return { id: randomId(), reach: 0, status: 'pending', createdAt: now, updatedAt: now };
}
