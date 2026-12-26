import type { Edit } from '../shared/protocol.js';
import { CLONE_ATTR, DATA_TAG, HIDDEN_ATTR, cleanHtml, cloneOf, copyOf, layoutOf, normalize, pagesOwn, wordsOf } from './dom.js';
import type { Session } from './session.js';

/** A text node that shows an edit instead of what the framework last rendered. */
interface Override {
  editId: string;
  /** What the framework rendered: the text as it is in source. */
  truth: string;
}

/** A copy that stands in for the framework's block until the code catches up. */
export interface Preview {
  block: HTMLElement;
  clone: HTMLElement;
}

/** Everything the editor has written on the page, over what the framework rendered, and how to take it back. */
export class Overlay {
  private readonly overrides = new Map<Text, Override>();
  /** The copy each block edit is shown by. */
  readonly previews = new Map<string, Preview>();
  /** Texts that show something for a moment, as a wording tried on, each with what it showed before. */
  private readonly trial = new Map<Text, string>();
  private readonly observer = new MutationObserver((records) => this.observed(records));

  constructor(private readonly session: Session) {
    this.observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true });
  }

  /** The text the framework last rendered into a node, whatever the page shows now. */
  truthOf(node: Text): string {
    return this.overrides.get(node)?.truth ?? this.trial.get(node) ?? node.data;
  }

  /** The words of a block as the framework rendered them. */
  wordsOf(block: Element): string {
    return wordsOf(
      block,
      (node) => this.truthOf(node),
      (element) => element.hasAttribute(CLONE_ATTR),
    );
  }

  /** The markup of a block as the framework rendered it. */
  htmlOf(block: HTMLElement): string {
    const copy = copyOf(block);
    const originals = layoutOf(block).runs.flat();
    const copies = layoutOf(copy).runs.flat();
    originals.forEach((node, index) => {
      const twin = copies[index];
      if (node instanceof Text && twin instanceof Text) twin.data = this.truthOf(node);
    });
    return cleanHtml(copy);
  }

  /** The edit that a text shows. */
  editOn(node: Text): string | undefined {
    return this.overrides.get(node)?.editId;
  }

  /** The texts on the page that show an edit. */
  textsOf(id: string): Text[] {
    return [...this.overrides].filter(([node, override]) => override.editId === id && node.isConnected).map(([node]) => node);
  }

  /** The edits that are shown inside a block, by a text or by the copy that stands in for it. */
  editsIn(block: HTMLElement): string[] {
    const texts = [...this.overrides].filter(([node]) => block.contains(node)).map(([, override]) => override.editId);
    const copies = [...this.previews].filter(([, { clone }]) => clone === block || clone.contains(block)).map(([id]) => id);
    return [...new Set([...texts, ...copies])];
  }

  /** The block edit whose copy is this element or holds it, with its preview. */
  previewOf(element: Element): [string, Preview] | null {
    const clone = cloneOf(element);
    return [...this.previews].find(([, preview]) => preview.clone === element || (clone && preview.clone === clone)) ?? null;
  }

  /** The framework's block that an element of the page stands for: itself, but for a copy. */
  blockOf(element: HTMLElement): HTMLElement {
    return this.previewOf(element)?.[1].block ?? element;
  }

  /** Has a text show an edit the person just made in it. */
  retype(node: Text, edit: Edit): void {
    const truth = this.truthOf(node);
    this.writing(() => {
      this.overrides.set(node, { editId: edit.id, truth });
      this.trial.delete(node);
      node.data = edit.after;
    });
  }

  /** Has every one of `nodes`, the texts an edit applies to, show it. Returns how many do. */
  show(edit: Edit, nodes: Text[]): number {
    const before = normalize(edit.before);
    return this.writing(
      () =>
        nodes.filter((node) => {
          if (!this.overrides.has(node)) {
            // One that shows something for a moment is left to it, and one React has not hydrated is not touched yet.
            if (this.trial.has(node)) return true;
            if (normalize(node.data) !== before || !this.session.hydration.settledFor(node.parentElement)) return false;
            this.overrides.set(node, { editId: edit.id, truth: node.data });
          }
          if (this.trial.has(node)) this.trial.set(node, edit.after);
          else if (node.data !== edit.after) node.data = edit.after;
          return true;
        }).length,
    );
  }

  /** Has only these texts show an edit: any other goes back to what the framework rendered. */
  keepOn(id: string, nodes: Text[]): void {
    const others = this.textsOf(id).filter((node) => !nodes.includes(node));
    if (others.length) this.writing(() => others.forEach((node) => this.giveBack(node)));
  }

  private giveBack(node: Text): void {
    const { truth } = this.overrides.get(node)!;
    // A text that shows something for a moment goes back to the framework's words once that moment is over.
    if (this.trial.has(node)) this.trial.set(node, truth);
    else if (node.isConnected) node.data = truth;
    this.overrides.delete(node);
  }

  /** Has a block edit shown by a copy in the block's place. */
  cover(edit: Edit, block: HTMLElement): void {
    const clone = copyOf(block);
    fillCopy(clone, edit.afterHtml ?? '');
    standIn(block, clone);
    this.previews.set(edit.id, { block, clone });
  }

  /** Stops showing an edit. With `restore`, texts go back to what the framework rendered. */
  release(id: string, restore: boolean): void {
    this.writing(() => {
      for (const [node, override] of this.overrides) {
        if (override.editId !== id) continue;
        if (restore) this.giveBack(node);
        else this.overrides.delete(node);
      }
    });
    this.session.mirrors.forget(id);
    const preview = this.previews.get(id);
    if (!preview) return;
    this.previews.delete(id);
    // Another edit of the same block may still stand in for it.
    if ([...this.previews.values()].some((other) => other.block === preview.block)) preview.clone.remove();
    else standDown(preview.block, preview.clone);
  }

  /** Lets go of texts that left the page, and stops showing edits that are gone. */
  keepOnly(known: Set<string>): void {
    for (const [node, { editId }] of [...this.overrides]) {
      if (!node.isConnected) this.overrides.delete(node);
      else if (!known.has(editId)) this.release(editId, true);
    }
    for (const id of [...this.previews.keys()]) if (!known.has(id)) this.release(id, false);
  }

  /** Shows a text in place without recording anything, to try a suggestion on. Null puts the page back. */
  tryOn(node: Text | null, text?: string): void {
    if (!this.trial.size && !node) return;
    this.writing(() => {
      for (const [other, shown] of this.trial) {
        if (other === node) continue;
        if (other.isConnected) other.data = shown;
        this.trial.delete(other);
      }
      if (node && text !== undefined) this.tryText(node, text);
    });
  }

  private tryText(node: Text, text: string): void {
    if (!this.trial.has(node)) this.trial.set(node, node.data);
    node.data = text;
  }

  /** Shows the words a text edit replaced, wherever this page shows its new ones, until `tryOn(null)`. Says whether there was such a place. */
  showWas(edit: Edit): boolean {
    this.tryOn(null);
    const nodes = this.showingNew(edit);
    this.writing(() => nodes.forEach((node) => this.tryText(node, edit.before)));
    return nodes.length > 0;
  }

  /** The texts on this page that show a text edit's new words, or are showing its old ones for a moment. */
  showingNew(edit: Edit): Text[] {
    if (edit.kind !== 'text' || edit.page !== this.session.page) return [];
    const after = normalize(edit.after);
    return this.session.finder.locate(edit).filter((node) => normalize(this.trial.get(node) ?? node.data) === after && !isCovered(node));
  }

  /** Reads something off the page with a text saying each of `texts` in turn. None is drawn: it says what it did again before the browser paints. */
  measure<T>(node: Text, texts: string[], read: () => T): T[] {
    return this.writing(() => {
      const shown = node.data;
      const found = texts.map((text) => {
        node.data = text;
        return read();
      });
      node.data = shown;
      return found;
    });
  }

  /** Writes to texts of the page. What the framework changed before is heard first, so that only what the editor writes is not heard. */
  private writing<T>(write: () => T): T {
    this.observed(this.observer.takeRecords());
    const held = this.overrides.size;
    const result = write();
    if (this.observer.takeRecords().length || this.overrides.size !== held) this.session.finder.lookAgain();
    return result;
  }

  /** Hears the page change. A framework that wrote to a text the editor had changed shows what the code says now. */
  private observed(records: MutationRecord[]): void {
    let changed = false;
    for (const record of records) {
      // Once the page is known to have changed, only a change of a text can tell more.
      if ((changed && record.type !== 'characterData') || !pagesOwn(record)) continue;
      changed = true;
      if (record.type !== 'characterData') continue;
      const node = record.target as Text;
      this.trial.delete(node);
      const override = this.overrides.get(node);
      this.overrides.delete(node);
      if (override) this.session.proof.report(override.editId, node.data);
    }
    if (!changed) return;
    this.session.finder.lookAgain();
    this.session.pageChanged();
  }
}

/** Puts a copy in a block's place: right after it, with the block hidden. */
export function standIn(block: HTMLElement, clone: HTMLElement): void {
  block.after(clone);
  block.setAttribute(HIDDEN_ATTR, '');
}

/** Takes a copy away and shows its block again. */
export function standDown(block: HTMLElement, clone: HTMLElement): void {
  clone.remove();
  block.removeAttribute(HIDDEN_ATTR);
}

/** Whether a text sits in a block that a copy stands in for, so that it is not seen. */
export const isCovered = (node: Text): boolean => !!node.parentElement?.closest(`[${HIDDEN_ATTR}]`);

/** Puts an edit's saved markup into a copy, without the marks around data that are there for an agent to read. */
export function fillCopy(clone: HTMLElement, html: string): void {
  const template = document.createElement('template');
  template.innerHTML = html;
  const source = template.content.firstElementChild;
  if (!source) return;
  for (const data of source.querySelectorAll(DATA_TAG)) data.replaceWith(...data.childNodes);
  clone.replaceChildren(...source.childNodes);
}
