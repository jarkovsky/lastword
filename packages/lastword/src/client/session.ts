import { type Edit, type EditTarget, type HubState, type Look, PAGE_TAG, type Resolution, type TextPart, type VariationRequest } from '../shared/protocol.js';
import type { HubClient } from './api.js';
import {
  CLONE_ATTR,
  HIDDEN_ATTR,
  LOCKED_ATTR,
  STAMP_ATTR,
  UNSEEN_ATTR,
  caretOffsetIn,
  chainOf,
  cleanHtml,
  cloneOf,
  contextFor,
  copyOf,
  directTextNodes,
  elementsWithStamp,
  escapeAttribute,
  hasFiber,
  inUi,
  layoutOf,
  normalize,
  placeCaret,
  randomId,
  sameChain,
  semanticize,
  stampFile,
  textNodesIn,
  withoutStamps,
  wordsOf,
  type Layout,
} from './dom.js';
import { looksLike, takeLook } from './look.js';
import { type SetAside, putBack, setUnseenAside } from './unseen.js';

/** A text node that shows an edit instead of what the framework last rendered. */
interface Override {
  editId: string;
  /** What the framework rendered: the text as it is in source. */
  truth: string;
}

/** One stretch of a text node that mixes written words with data. */
interface Piece {
  fixed: boolean;
  /** The text as the framework rendered it. */
  text: string;
  /** The text the page showed when editing began. */
  shown: string;
  lock?: HTMLElement;
}

/** One text node of the block being edited, and what stands for it in the copy. */
interface Atom {
  original: Text;
  truth: string;
  shown: string;
  /** The copy's node. Null once it has been split into pieces. */
  copy: Text | null;
  pristine: Text | null;
  kind: 'fixed' | 'data' | 'mixed';
  lock?: HTMLElement;
  pieces?: Piece[];
}

/** A block being edited right now. The person types into `clone`; `block` is hidden and untouched. */
export interface ActiveEdit {
  block: HTMLElement;
  clone: HTMLElement;
  /** A second copy that is never shown or typed into: the block as it is in source. */
  pristine: HTMLElement | null;
  /** The block's runs of text. Null when the copy is free-form and becomes a block edit. */
  runs: Atom[][] | null;
  /** The structure of the copy when editing began. */
  shape: string;
  /** Set when the copy is the preview of an edit that already exists. */
  editId?: string;
  /** Words hidden from the eye that are out of the copy while it is typed into (`unseen.ts`). */
  aside: SetAside[];
}

/** A copy that stands in for a block until the code catches up. */
interface Preview {
  /** The framework's block. */
  block: HTMLElement;
  clone: HTMLElement;
}

interface Change {
  atom: Atom;
  after: string;
}

export interface SessionHooks {
  /** Something visible changed: edits, statuses, or where they sit on the page. */
  changed(): void;
  notify(message: string): void;
}

/** Statuses in which an edit can still be retyped or thrown away without asking the agent. */
const REPLACEABLE = new Set<Edit['status']>(['pending', 'sent', 'failed', 'mismatch']);
const SHOWN = new Set<Edit['status']>(['pending', 'sent', 'working', 'applied']);
/**
 * Whether the code is said to hold an edit while this page has yet to show it by itself:
 * an agent reported it done, or Last Word wrote it into the file. Either way the page is
 * the proof, and the edit is watched until the framework renders the new text.
 */
const unproven = (edit: Edit | undefined): boolean =>
  !!edit && (edit.status === 'applied' || (edit.status === 'landed' && !!edit.direct && edit.confirmedBy === 'source'));
/** How long the page waits for a code change to show after the agent reports it. */
const APPLIED_GRACE_MS = 8000;
/** How long the page is given to change by itself before the server is asked what it sends now. */
const PEEK_AFTER_MS = 2500;
const PEEK_EVERY_MS = 3000;
/** Where the edits this page was already reloaded for are remembered, so it happens once for each. */
const RELOADED_KEY = 'lastword:reloaded';
/** How long a mirrored text may keep showing an edit after the edit landed elsewhere on the page. */
const LANDED_GRACE_MS = 3000;
const OPTIMISTIC_MS = 5000;
/** How long after the agent reports a note done the page is given to show the change, before it is said to look as before. */
const LOOK_GRACE_MS = 4000;
/** How often an element that looks as before is looked at again, while its card is open. */
const LOOK_AGAIN_MS = 2000;

/** How the element of a finished note compares with the picture taken of it when the note was sent. */
export interface Before {
  look: Look;
  /** The element as it is on the page now. */
  block: HTMLElement;
  /**
   * - `changed`: it looks different now. The picture is worth showing.
   * - `same`: it looks exactly as it did. Either the change is not one to be seen here, or the page has not taken it.
   * - `settling`: it looks as it did, and the agent finished a moment ago: the page may be about to change.
   */
  state: 'changed' | 'same' | 'settling';
}

/**
 * Owns the edits on this page: starts and finishes editing, keeps the page
 * showing every unfinished edit, and watches the framework's own updates to
 * learn when an edit has really landed.
 */
export class Session {
  state: HubState = { edits: [], variations: [], agent: { connected: false, waiting: false }, activity: [] };
  active: ActiveEdit | null = null;
  /** False until the hub has answered, and again while it cannot be reached. */
  online = false;

  private overrides = new Map<Text, Override>();
  private previews = new Map<string, Preview>();
  /** Texts elsewhere on the page that come from the same place in source as an edit. */
  private mirrors = new Map<string, Set<Text>>();
  private resolutions = new WeakMap<Text, Resolution>();
  private reported = new Map<string, string>();
  private appliedSince = new Map<string, number>();
  /** Edits the server already sends in the page, while this page still shows the old version. */
  private behind = new Set<string>();
  private peeking = false;
  private peekedAt = 0;
  private widenedAt = new Map<string, number>();
  /** Changes made here that the hub has not echoed back yet. */
  private optimistic = new Map<string, { edit: Edit; at: number }>();
  private tombstones = new Map<string, number>();
  /**
   * Texts that show something for a moment without anything being recorded: a wording tried on, or the
   * words an edit replaced while "Hold to see before" is held. Each with what it showed before, to go back to.
   */
  private trial = new Map<Text, string>();
  private timers = new Set<string>();
  private tasks = new Set<Promise<unknown>>();
  /** The page has loaded and had a moment: what React was going to hydrate at once, it has. */
  private settled = false;
  /** Long enough after loading that an element React has still not claimed is not going to be. */
  private patient = false;
  private reactSeen = false;
  private observer: MutationObserver;
  private reconcileTimer: number | null = null;
  /** How the element of each note looked when the note was sent. Null when the hub holds no picture of it. */
  private looks = new Map<string, Look | null>();
  /** Whether an element still looks like its picture, as last compared. Comparing takes a moment, so it is not done on every redraw. */
  private likeness = new Map<string, { at: number; like: boolean; wait: number }>();

  constructor(
    private readonly api: HubClient,
    private readonly hooks: SessionHooks,
  ) {
    this.observer = new MutationObserver((records) => this.observed(records));
    this.observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true });
    const settle = (): void => {
      window.setTimeout(() => {
        this.settled = true;
        this.refresh();
      }, 1200);
      window.setTimeout(() => {
        this.patient = true;
        this.refresh();
      }, 6000);
    };
    if (document.readyState === 'complete') settle();
    else window.addEventListener('load', settle, { once: true });
  }

  get page(): string {
    return location.pathname;
  }

  edit(id: string): Edit | undefined {
    return this.state.edits.find((edit) => edit.id === id);
  }

  /** Edits made on the page that is open now. */
  pageEdits(): Edit[] {
    return this.state.edits.filter((edit) => edit.page === this.page);
  }

  setState(remote: HubState): void {
    const now = Date.now();
    const remoteIds = new Set(remote.edits.map((edit) => edit.id));
    for (const [id, at] of this.tombstones) {
      if (!remoteIds.has(id) || now - at > OPTIMISTIC_MS) this.tombstones.delete(id);
    }
    let edits = remote.edits.filter((edit) => !this.tombstones.has(edit.id));
    for (const [id, local] of this.optimistic) {
      const theirs = remote.edits.find((edit) => edit.id === id);
      if ((theirs && theirs.updatedAt >= local.edit.updatedAt) || now - local.at > OPTIMISTIC_MS) {
        this.optimistic.delete(id);
        continue;
      }
      edits = edits.filter((edit) => edit.id !== id);
      edits.push(local.edit);
    }
    edits.sort((a, b) => a.createdAt - b.createdAt);
    for (const edit of edits) {
      if (unproven(edit)) {
        if (!this.appliedSince.has(edit.id)) this.appliedSince.set(edit.id, now);
      } else {
        this.appliedSince.delete(edit.id);
      }
    }
    this.state = { ...remote, edits };
    this.online = true;
    this.refresh();
  }

  setOffline(): void {
    if (!this.online) return;
    this.online = false;
    this.hooks.changed();
  }

  private refresh(): void {
    this.reconcile();
    this.hooks.changed();
  }

  // ---- Looking things up ----

  /** The stamps of an element and of everything that rendered it, nearest first. */
  private fullChain(element: Element): string[] {
    const chain = chainOf(element);
    const own = element.getAttribute(STAMP_ATTR);
    return own && chain[0] !== own ? [own, ...chain] : chain;
  }

  targetOf(element: Element): EditTarget {
    const chain = this.fullChain(element);
    const own = element.getAttribute(STAMP_ATTR) ?? undefined;
    return {
      parent: own,
      callers: own ? chain.slice(1) : chain,
      tag: element.localName,
      context: contextFor(element, (heading) => this.truthText(heading)),
    };
  }

  /** Asks the hub where each text node comes from. Answers are remembered per node. */
  async resolve(nodes: Text[]): Promise<Map<Text, Resolution>> {
    const unknown = nodes.filter((node) => !this.resolutions.has(node) && node.parentElement);
    if (unknown.length) {
      const items = unknown.map((node) => {
        const chain = this.fullChain(node.parentElement as Element);
        const own = (node.parentElement as Element).getAttribute(STAMP_ATTR) ?? undefined;
        return { text: this.truthOf(node), parent: own, callers: own ? chain.slice(1) : chain };
      });
      try {
        const answers = await this.api.resolve(items);
        unknown.forEach((node, index) => this.resolutions.set(node, answers[index]));
      } catch {
        // Without the hub nothing is known; the nodes stay unresolved and editable.
      }
    }
    const result = new Map<Text, Resolution>();
    for (const node of nodes) {
      const resolution = this.resolutions.get(node);
      if (resolution) result.set(node, resolution);
    }
    return result;
  }

  /** What is already known about a text node, without asking. */
  known(node: Text): Resolution | undefined {
    return this.resolutions.get(node);
  }

  /** The text the framework last rendered into a node, whatever the page shows now. */
  truthOf(node: Text): string {
    const tried = this.trial.get(node);
    if (tried !== undefined && !this.overrides.has(node)) return tried;
    return this.overrides.get(node)?.truth ?? node.data;
  }

  /** The edit a text node is showing, if any. */
  editOn(node: Text): Edit | undefined {
    const override = this.overrides.get(node);
    return override ? this.edit(override.editId) : undefined;
  }

  /** An edit the agent has in hand that touches a block. Such a block cannot be edited until the agent is done. */
  busy(block: HTMLElement): Edit | null {
    const inHand = (id: string): Edit | null => {
      const edit = this.edit(id);
      return edit && (edit.status === 'working' || edit.status === 'applied') ? edit : null;
    };
    for (const [node, override] of this.overrides) {
      if (block.contains(node) && inHand(override.editId)) return inHand(override.editId);
    }
    for (const [id, preview] of this.previews) {
      if ((preview.clone === block || preview.clone.contains(block)) && inHand(id)) return inHand(id);
    }
    return null;
  }

  /** How many other texts on the page are fed by the same place in source as this one, as far as the page can tell. */
  shared(node: Text): number {
    const parent = node.parentElement;
    const own = parent?.getAttribute(STAMP_ATTR);
    if (!parent || !own) return 0;
    const chain = this.fullChain(parent);
    const text = normalize(this.truthOf(node));
    let count = 0;
    for (const element of elementsWithStamp(own)) {
      if (!sameChain(this.fullChain(element), chain)) continue;
      for (const other of directTextNodes(element)) {
        if (other !== node && normalize(this.truthOf(other)) === text) count++;
      }
    }
    return count;
  }

  /** Whether everything in a block is data, so there is nothing to retype. */
  async isAllData(block: HTMLElement): Promise<boolean> {
    if (cloneOf(block)) return false;
    const nodes = textNodesIn(block).filter((node) => !cloneOf(node));
    if (!nodes.length) return false;
    const resolutions = await this.resolve(nodes);
    return nodes.every((node) => resolutions.get(node)?.kind === 'data');
  }

  /** Where an edit's elements may be, from the stamps it was made with. `loose` means the stamps no longer match. */
  private elementsFor(edit: Edit): { elements: HTMLElement[]; loose: boolean } {
    const { parent, callers, tag } = edit.target;
    if (!parent) return { elements: this.unstamped(tag, callers), loose: true };
    const wanted = [parent, ...callers];
    const stamped = elementsWithStamp(parent);
    const exact = stamped.filter((element) => sameChain(this.fullChain(element), wanted));
    if (exact.length) return { elements: exact, loose: false };
    if (stamped.length) return { elements: stamped, loose: false };
    // The code changed and lines moved. Look at every element of the same kind from the same file.
    let elements: HTMLElement[] = [];
    try {
      const selector = `${tag}[${STAMP_ATTR}^="${escapeAttribute(stampFile(parent))}:"]`;
      elements = [...document.querySelectorAll<HTMLElement>(selector)].filter((element) => !cloneOf(element));
    } catch {
      // An unusual tag name; nothing to find.
    }
    return { elements, loose: true };
  }

  /**
   * Elements without a stamp of their own, which is what a Markdown file renders:
   * every element of that kind that the same components put on the page.
   */
  private unstamped(tag: string, callers: string[]): HTMLElement[] {
    let elements: HTMLElement[] = [];
    try {
      elements = [...document.querySelectorAll<HTMLElement>(`${tag}:not([${STAMP_ATTR}])`)];
    } catch {
      // An unusual tag name; nothing to find.
    }
    return elements.filter(
      (element) => !inUi(element) && !cloneOf(element) && sameChain(this.fullChain(element), callers),
    );
  }

  /** The framework's text nodes an edit applies to: every place on the page fed by the same source. */
  private locate(edit: Edit): Text[] {
    const before = normalize(edit.before);
    const after = normalize(edit.after);
    const nodes = new Set<Text>();
    const fits = (node: Text): boolean => {
      const override = this.overrides.get(node);
      if (override) return override.editId === edit.id;
      const shown = normalize(node.data);
      return shown === before || shown === after;
    };
    for (const [node, override] of this.overrides) {
      if (override.editId === edit.id && node.isConnected) nodes.add(node);
    }
    for (const element of this.elementsFor(edit).elements) {
      for (const node of directTextNodes(element)) if (fits(node)) nodes.add(node);
    }
    for (const node of this.mirrors.get(edit.id) ?? []) {
      if (node.isConnected && fits(node)) nodes.add(node);
    }
    return [...nodes];
  }

  /** How many places on this page an edit changes. */
  places(edit: Edit): number {
    if (edit.kind !== 'text' || edit.page !== this.page) return 1;
    return Math.max(1, this.locate(edit).length);
  }

  /** The elements an edit's indicator should sit on. */
  anchors(edit: Edit): (HTMLElement | Text)[] {
    if (edit.page !== this.page) return [];
    // A message about the page is pinned to nothing.
    if (edit.target.tag === PAGE_TAG) return [];
    const preview = this.previews.get(edit.id);
    if (preview?.clone.isConnected) return [preview.clone];
    if (edit.kind === 'text') {
      return this.locate(edit).filter((node) => !node.parentElement?.closest(`[${HIDDEN_ATTR}]`));
    }
    const block = this.findBlock(edit);
    if (!block) return [];
    // A block the person retyped is shown by its copy, and so is what is pinned to it.
    if (block.hasAttribute(HIDDEN_ATTR)) {
      for (const other of this.previews.values()) if (other.block === block && other.clone.isConnected) return [other.clone];
    }
    return [block];
  }

  /** The framework's block a block-level edit or a note points at. */
  private findBlock(edit: Edit): HTMLElement | null {
    const { elements, loose } = this.elementsFor(edit);
    if (!elements.length) return null;
    const wanted = wordsFor(edit);
    const matches = (element: HTMLElement): boolean => {
      const text = normalize(this.truthText(element));
      return wanted.includes(edit.kind === 'note' ? text.slice(0, 400) : text);
    };
    const match = elements.find(matches);
    if (match) return match;
    if (!loose && elements.length === 1) return elements[0];
    // An agent's change may have given it other words. Among as many elements as there were, it is the one in the same place.
    const was = this.lookOf(edit);
    return was && was.of === elements.length && was.index !== undefined ? (elements[was.index] ?? null) : null;
  }

  /**
   * Whether an element the editor holds for an edit no longer shows that edit's
   * block. While the agent's change comes in, the framework may keep an element
   * and give it the words of its neighbour: a list that loses one item and gains
   * another keeps every element it had.
   */
  private reused(edit: Edit, block: HTMLElement): boolean {
    if (edit.status !== 'working' && edit.status !== 'applied') return false;
    return !wordsFor(edit).includes(normalize(this.truthText(block)));
  }

  /** The elements a framework may hand a block's words to: those of its kind next to it. */
  private neighbours(block: HTMLElement): HTMLElement[] {
    return [...(block.parentElement?.children ?? [])].filter(
      (sibling): sibling is HTMLElement =>
        sibling instanceof HTMLElement && sibling !== block && sibling.localName === block.localName && !sibling.hasAttribute(CLONE_ATTR),
    );
  }

  /** Where a block is now, if its words went to a neighbour. */
  private movedTo(block: HTMLElement, words: string[]): HTMLElement | null {
    return this.neighbours(block).find((sibling) => words.includes(normalize(this.truthText(sibling)))) ?? null;
  }

  /** The words of a block as the framework rendered them. */
  private truthText(block: Element): string {
    return wordsOf(
      block,
      (node) => this.truthOf(node),
      (element) => element.hasAttribute(CLONE_ATTR),
    );
  }

  /** The markup of a block as the framework rendered it. */
  private truthHtml(block: HTMLElement): string {
    const copy = copyOf(block);
    const originals = layoutOf(block).runs.flat();
    const copies = layoutOf(copy).runs.flat();
    originals.forEach((node, index) => {
      const twin = copies[index];
      if (node instanceof Text && twin instanceof Text) twin.data = this.truthOf(node);
    });
    return cleanHtml(copy);
  }

  private previewOf(element: HTMLElement): [string, Preview] | null {
    const clone = cloneOf(element);
    for (const entry of this.previews) {
      if (entry[1].clone === element || (clone && entry[1].clone === clone)) return entry;
    }
    return null;
  }

  // ---- Editing ----

  /**
   * Starts editing a block. The person types into a copy placed right after the
   * block, so the framework's own nodes are never touched by the browser's editing.
   */
  begin(block: HTMLElement): ActiveEdit {
    if (this.active) this.commit();
    this.tryOn(null);

    // A block that already shows a preview is edited further in that same copy.
    const existing = this.previewOf(block);
    if (existing) {
      const [editId, preview] = existing;
      preview.clone.contentEditable = 'true';
      const aside = setUnseenAside(preview.clone);
      this.active = { block: preview.block, clone: preview.clone, pristine: null, runs: null, shape: '', editId, aside };
      return this.active;
    }

    const clone = copyOf(block);
    const pristine = clone.cloneNode(true) as HTMLElement;
    const original = layoutOf(block);
    const copy = layoutOf(clone);
    const clean = layoutOf(pristine);
    const aligned =
      original.runs.length === copy.runs.length && original.runs.every((run, i) => run.length === copy.runs[i].length);
    let runs: Atom[][] | null = null;
    if (aligned) {
      runs = [];
      original.runs.forEach((run, i) => {
        if (!original.visible[i]) return;
        runs?.push(
          run.map((node, j): Atom => {
            const text = node as Text;
            const truth = this.truthOf(text);
            const twin = clean.runs[i][j] as Text;
            twin.data = truth;
            return { original: text, truth, shown: text.data, copy: copy.runs[i][j] as Text, pristine: twin, kind: 'fixed' };
          }),
        );
      });
    }

    block.after(clone);
    block.setAttribute(HIDDEN_ATTR, '');
    clone.contentEditable = 'true';
    clone.spellcheck = false;
    // Measured in the page, where the copy is styled as the block is.
    const aside = setUnseenAside(clone);

    this.active = { block, clone, pristine, runs, shape: copy.shape, aside };
    void this.lockData(this.active);
    return this.active;
  }

  /** Makes the data inside the copy impossible to type into. */
  private async lockData(active: ActiveEdit): Promise<void> {
    if (!active.runs) return;
    const atoms = active.runs.flat().filter((atom) => normalize(atom.truth));
    const resolutions = await this.resolve(atoms.map((atom) => atom.original));
    if (this.active !== active) return;
    const caret = caretOffsetIn(active.clone);
    let locked = false;
    for (const atom of atoms) {
      const resolution = resolutions.get(atom.original);
      if (!resolution || !atom.copy?.isConnected) continue;
      if (resolution.kind === 'data') {
        lockWhole(atom, 'data');
        locked = true;
      } else if (resolution.kind === 'mixed') {
        if (!lockParts(atom, resolution.parts)) lockWhole(atom, 'mixed');
        locked = true;
      }
    }
    if (!locked) return;
    if (caret !== null) placeCaret(active.clone, caret);
    this.hooks.changed();
  }

  cancel(): void {
    const active = this.active;
    if (!active) return;
    this.active = null;
    putBack(active.aside);
    if (active.editId) {
      // The copy is an existing preview: put its saved content back.
      const edit = this.edit(active.editId);
      if (edit?.afterHtml) fillPreview(active.clone, edit.afterHtml);
      active.clone.contentEditable = 'false';
    } else {
      active.clone.remove();
      active.block.removeAttribute(HIDDEN_ATTR);
    }
    this.observer.takeRecords();
    this.hooks.changed();
  }

  /** Finishes editing and turns what changed into edits. */
  commit(): void {
    const active = this.active;
    if (!active) return;
    this.active = null;
    putBack(active.aside);
    semanticize(active.clone);
    // A line break cannot be typed here. One the block did not have is what the browser leaves to hold the caret
    // in a text that was emptied beside words that cannot be typed into, and it is not part of what was typed.
    if (active.pristine && !active.pristine.querySelector('br')) for (const br of active.clone.querySelectorAll('br')) br.remove();

    if (active.editId) {
      this.commitPreview(active);
    } else {
      const layout = layoutOf(active.clone);
      const changes = layout.shape === active.shape ? textChanges(active, layout) : null;
      if (changes) this.commitText(active, changes);
      else this.commitBlock(active);
    }
    this.refresh();
  }

  /** The structure is unchanged: each retyped text becomes its own edit. */
  private commitText(active: ActiveEdit, changes: Change[]): void {
    active.clone.remove();
    active.block.removeAttribute(HIDDEN_ATTR);
    for (const change of changes) this.setTextEdit(change.atom.original, change.after);
  }

  /** The structure changed: the whole block becomes one edit, shown by the copy. */
  private commitBlock(active: ActiveEdit): void {
    const beforeHtml = active.pristine ? cleanHtml(active.pristine) : this.truthHtml(active.block);
    const afterHtml = cleanHtml(active.clone);
    const restore = (): void => {
      active.clone.remove();
      active.block.removeAttribute(HIDDEN_ATTR);
    };
    if (afterHtml === beforeHtml) {
      restore();
      return;
    }
    const seen = wordsOf(active.clone, undefined, (element) => element.hasAttribute(UNSEEN_ATTR));
    if (!normalize(seen) && normalize(this.truthText(active.block))) {
      // Every word that is seen was removed. Taking an element out is not a change of words: that is what a note is for.
      restore();
      this.hooks.notify('Nothing was changed. To have this removed, pin a note to it.');
      return;
    }
    this.dropTextEditsIn(active.block);
    unlock(active.clone);
    active.clone.contentEditable = 'false';
    const now = Date.now();
    const edit: Edit = {
      id: randomId(),
      kind: 'block',
      page: this.page,
      target: this.targetOf(active.block),
      before: normalize(this.truthText(active.block)),
      after: normalize(wordsOf(active.clone)),
      beforeHtml,
      afterHtml,
      reach: 0,
      status: 'pending',
      createdAt: now,
      updatedAt: now,
    };
    this.previews.set(edit.id, { block: active.block, clone: active.clone });
    this.putEdit(edit);
    this.save(edit);
  }

  /** The copy belonged to an edit that already exists: update that edit. */
  private commitPreview(active: ActiveEdit): void {
    const edit = active.editId ? this.edit(active.editId) : undefined;
    active.clone.contentEditable = 'false';
    if (!edit) return;
    const afterHtml = cleanHtml(active.clone);
    const after = normalize(wordsOf(active.clone));
    if (!after || afterHtml === edit.beforeHtml) {
      this.discard(edit.id);
      return;
    }
    if (afterHtml === edit.afterHtml) return;
    const updated: Edit = { ...edit, after, afterHtml, status: 'pending', result: undefined, updatedAt: Date.now() };
    this.putEdit(updated);
    this.save(updated);
  }

  /** Records that one text should read differently, and shows it wherever that text appears. */
  private setTextEdit(node: Text, typed: string): void {
    const parent = node.parentElement;
    if (!parent) return;
    const truth = this.truthOf(node);
    const existing = this.overrides.get(node);
    const previous = existing ? this.edit(existing.editId) : undefined;

    if (normalize(typed) === normalize(truth)) {
      // Typed back to what the code says: there is nothing left to change.
      if (existing) this.discard(existing.editId);
      return;
    }
    // A new edit replaces an earlier one on the same text that did not work out.
    for (const other of this.pageEdits()) {
      if (other.kind !== 'text' || (other.status !== 'failed' && other.status !== 'mismatch')) continue;
      if (this.locate(other).includes(node)) this.discard(other.id);
    }

    const reuse = previous && REPLACEABLE.has(previous.status) ? previous : undefined;
    if (existing && !reuse) this.release(existing.editId, true);
    const resolution = this.resolutions.get(node);
    const now = Date.now();
    const edit: Edit = {
      id: reuse?.id ?? randomId(),
      kind: 'text',
      page: this.page,
      target: this.targetOf(parent),
      before: truth,
      after: keepEdgeSpace(truth, typed),
      resolution: resolution?.kind === 'data' ? undefined : resolution,
      reach: 0,
      status: 'pending',
      createdAt: reuse?.createdAt ?? now,
      updatedAt: now,
    };
    this.putEdit(edit);

    this.flush();
    this.overrides.set(node, { editId: edit.id, truth });
    this.trial.delete(node);
    node.data = edit.after;
    this.observer.takeRecords();
    edit.reach = Math.max(0, this.applyText(edit) - 1);
    this.track(this.finishTextEdit(edit, node));
  }

  private async finishTextEdit(edit: Edit, node: Text): Promise<void> {
    if (!edit.resolution) {
      try {
        const [resolution] = await this.api.resolve([
          { text: edit.before, parent: edit.target.parent, callers: edit.target.callers },
        ]);
        if (resolution.kind !== 'data') edit.resolution = resolution;
        this.resolutions.set(node, resolution);
      } catch {
        // Saved without a resolution; the agent will search.
      }
    }
    await this.widen(edit, true);
    if (this.edit(edit.id) !== edit) return;
    edit.reach = Math.max(0, this.applyText(edit) - 1);
    this.save(edit);
    this.hooks.changed();
  }

  /**
   * Looks for the same text elsewhere on the page and checks whether it comes from
   * the same place in source. If so, those places change with the edit.
   */
  private async widen(edit: Edit, force = false): Promise<void> {
    const source = edit.resolution?.kind === 'literal' ? edit.resolution.source : null;
    if (!source) return;
    const now = Date.now();
    if (!force && now - (this.widenedAt.get(edit.id) ?? 0) < 2000) return;
    this.widenedAt.set(edit.id, now);

    const before = normalize(edit.before);
    const known = new Set(this.locate(edit));
    const candidates = textNodesIn(document.body).filter(
      (node) => !known.has(node) && !this.overrides.has(node) && !inUi(node) && !cloneOf(node) && normalize(node.data) === before,
    );
    if (!candidates.length) return;
    const resolutions = await this.resolve(candidates);
    const mirrors = this.mirrors.get(edit.id) ?? new Set<Text>();
    let found = false;
    for (const node of candidates) {
      const resolution = resolutions.get(node);
      if (resolution?.kind !== 'literal') continue;
      if (resolution.source.file !== source.file || resolution.source.start !== source.start) continue;
      mirrors.add(node);
      found = true;
    }
    if (!found) return;
    this.mirrors.set(edit.id, mirrors);
    if (!force) this.refresh();
  }

  // ---- Blocks and notes ----

  /**
   * Throws away text edits that only live inside a block that is being replaced
   * or removed. An edit that also shows somewhere else on the page stays.
   */
  private dropTextEditsIn(block: HTMLElement): void {
    const ids = new Set<string>();
    for (const [node, override] of this.overrides) if (block.contains(node)) ids.add(override.editId);
    for (const id of ids) {
      const elsewhere = [...this.overrides].some(([node, override]) => override.editId === id && !block.contains(node));
      const edit = this.edit(id);
      if (!elsewhere && edit && REPLACEABLE.has(edit.status)) this.discard(id);
    }
  }

  /**
   * Pins a request in words to an element, or rewords one that is already there.
   * `quote` holds the words the person had selected, when the note is about those.
   * Without an element the note is a message about the page as a whole.
   */
  setNote(block: HTMLElement | null, note: string, existingId?: string, quote?: string): string {
    const previous = existingId ? this.edit(existingId) : undefined;
    const target = block ? (this.previewOf(block)?.[1].block ?? block) : null;
    const now = Date.now();
    const edit: Edit = {
      id: previous?.id ?? randomId(),
      kind: 'note',
      page: previous?.page ?? this.page,
      target: previous?.target ?? (target ? this.targetOf(target) : { callers: [], tag: PAGE_TAG }),
      before: previous?.before ?? (target ? normalize(this.truthText(target)).slice(0, 400) : ''),
      after: '',
      note,
      quote: previous?.quote ?? (quote ? normalize(quote).slice(0, 400) : undefined),
      reach: 0,
      status: 'pending',
      createdAt: previous?.createdAt ?? now,
      updatedAt: now,
    };
    this.putEdit(edit);
    this.save(edit);
    this.hooks.changed();
    return edit.id;
  }

  /**
   * Where something on the page is written, as `file:line:column`, for opening it
   * in a code editor. Null when the page does not know, as for data.
   */
  placeOf(target: Text | Element | Edit): string | null {
    const ofRange = (resolution: Resolution | undefined): string | null =>
      resolution && (resolution.kind === 'literal' || resolution.kind === 'mixed')
        ? `${resolution.source.file}:${resolution.source.line}:${resolution.source.column}`
        : resolution?.kind === 'ambiguous' && resolution.candidates[0]
          ? `${resolution.candidates[0].file}:${resolution.candidates[0].line}:${resolution.candidates[0].column}`
          : null;
    if (target instanceof Text) {
      return ofRange(this.resolutions.get(target)) ?? (target.parentElement ? this.placeOf(target.parentElement) : null);
    }
    if (target instanceof Element) {
      const source = this.previewOf(target as HTMLElement)?.[1].block ?? target;
      return source.closest(`[${STAMP_ATTR}]`)?.getAttribute(STAMP_ATTR) ?? null;
    }
    return ofRange(target.kind === 'text' ? target.resolution : undefined) ?? target.target.parent ?? target.target.callers[0] ?? ofRange(target.resolution);
  }

  /** Asks the hub to open a place of the code in the person's editor. */
  async open(place: string): Promise<void> {
    try {
      const result = await this.api.open(place);
      if (result.opened) {
        this.hooks.notify(`Opened in ${result.detail}.`);
        return;
      }
      const short = result.place.replace(/:\d+$/, '');
      const copied = await navigator.clipboard.writeText(short).then(
        () => true,
        () => false,
      );
      this.hooks.notify(`${result.detail} ${copied ? `Copied ${short} instead.` : `It is at ${short}.`}`);
    } catch {
      this.hooks.notify('Could not reach the dev server.');
    }
  }

  /** Replaces the words of one text with a suggestion, as an edit waiting to be sent. */
  applySuggestion(node: Text, text: string): void {
    this.tryOn(null);
    if (!node.isConnected) return;
    this.setTextEdit(node, text);
    this.refresh();
  }

  /** Shows a text in place without recording anything, to try a suggestion on. Null puts the page back. */
  tryOn(node: Text | null, text?: string): void {
    if (!this.trial.size && !node) return;
    this.flush();
    for (const [other, shown] of this.trial) {
      if (other === node) continue;
      if (other.isConnected) other.data = shown;
      this.trial.delete(other);
    }
    if (node && text !== undefined) {
      if (!this.trial.has(node)) this.trial.set(node, node.data);
      node.data = text;
    }
    this.observer.takeRecords();
  }

  /**
   * Shows the words a text edit replaced, in every place on this page that shows its new words, the way
   * the editor shows any change: by writing them into those text nodes. Nothing is recorded. Null puts
   * the new words back; a node the framework wrote to meanwhile is left as the framework wrote it.
   * Returns whether there was a place to show them in.
   */
  showWas(edit: Edit | null): boolean {
    this.tryOn(null);
    const nodes = edit ? this.showingNew(edit) : [];
    if (!edit || !nodes.length) return false;
    this.flush();
    for (const node of nodes) {
      this.trial.set(node, node.data);
      node.data = edit.before;
    }
    this.observer.takeRecords();
    return true;
  }

  /** The texts on this page that show a text edit's new words, or are showing its old ones for a moment. */
  private showingNew(edit: Edit): Text[] {
    if (edit.kind !== 'text' || edit.page !== this.page) return [];
    const after = normalize(edit.after);
    return this.locate(edit).filter((node) => normalize(this.trial.get(node) ?? node.data) === after && !node.parentElement?.closest(`[${HIDDEN_ATTR}]`));
  }

  /** Whether the words a text edit replaced can be shown in place: the page shows its new words somewhere. */
  canPeek(edit: Edit): boolean {
    return this.showingNew(edit).length > 0;
  }

  // ---- Sending and undoing ----

  /** Sends what is waiting on every page, or only the edits named. */
  /** Sends what waits. Returns how many of those changes are left for an agent: the rest is in the code already. */
  async send(only?: string[]): Promise<number> {
    if (this.active) this.commit();
    // Edits made a moment ago may still be on their way to the hub.
    while (this.tasks.size) await Promise.allSettled([...this.tasks]);
    const pending = this.state.edits.filter((edit) => edit.status === 'pending' && (!only || only.includes(edit.id)));
    if (!pending.length) return 0;
    for (const edit of pending) this.picture(edit);
    for (const edit of pending) this.putEdit({ ...edit, status: 'sent', updatedAt: Date.now() });
    this.hooks.changed();
    try {
      return (await this.api.send(pending.map((edit) => edit.id))).handed ?? pending.length;
    } catch {
      this.hooks.notify('Could not send. Is the dev server still running?');
      return 0;
    }
  }

  /** Throws an edit away and puts the page back. */
  discard(id: string): void {
    this.dropEdit(id);
    this.release(id, true);
    void this.api.deleteEdit(id).catch(() => undefined);
    this.hooks.changed();
  }

  /** Clears finished edits from the page. The code is not touched. */
  dismiss(ids: string[]): void {
    for (const id of ids) {
      this.dropEdit(id);
      this.release(id, false);
    }
    void this.api.dismiss(ids).catch(() => undefined);
    this.hooks.changed();
  }

  /**
   * Takes an edit back from the agent. It waits on the page again, unsent. An answer to a note
   * is not something that waits: taken back, the note stands as the agent had answered it, which
   * the hub knows and tells.
   */
  async recall(id: string): Promise<void> {
    const edit = this.edit(id);
    if (!edit) return;
    this.reported.delete(id);
    if (!edit.thread?.length) {
      this.putEdit({ ...edit, status: 'pending', result: undefined, updatedAt: Date.now() });
      this.refresh();
    }
    await this.api.recall(id).catch(() => this.hooks.notify('Could not take it back. Is the dev server still running?'));
  }

  /**
   * Answers what the agent made of a note with another request, such as "even lighter".
   * The note goes to the agent again, with everything that was said about it before.
   */
  async follow(id: string, note: string): Promise<void> {
    const edit = this.edit(id);
    const text = note.trim();
    if (!edit || !text) return;
    // What the element reads now: the agent may have given it other words, and it is found by its words.
    const block = edit.page === this.page ? this.findBlock(edit) : null;
    const shows = block ? normalize(this.truthText(block)).slice(0, 400) : undefined;
    this.answer(edit, { note: text, undo: undefined, before: shows ?? edit.before });
    await this.api.follow(id, text, shows).catch(() => this.unanswer(edit, 'Could not send. Is the dev server still running?'));
  }

  /**
   * Turns down what the agent made of a note. Nothing but an agent changes the code for a note,
   * so it is an agent that is asked to put the code back as it was before the note.
   */
  async reject(id: string): Promise<void> {
    const edit = this.edit(id);
    if (!edit) return;
    this.answer(edit, { undo: true });
    await this.api.reject(id).catch(() => this.unanswer(edit, 'Could not ask for it to be put back. Is the dev server still running?'));
  }

  /** Shows a note as answered by the person and on its way, until the hub says how it stands. */
  private answer(edit: Edit, next: Partial<Edit>): void {
    const now = Date.now();
    const thread = [...(edit.thread ?? [])];
    if (edit.undo) thread.push({ by: 'person', text: '', at: edit.updatedAt, undo: true });
    else if (edit.note) thread.push({ by: 'person', text: edit.note, at: edit.updatedAt });
    if (edit.result) thread.push({ by: 'agent', text: edit.result, at: now });
    this.reported.delete(edit.id);
    this.likeness.delete(edit.id);
    this.putEdit({ ...edit, ...next, thread, result: undefined, confirmedBy: undefined, status: 'sent', updatedAt: now });
    this.refresh();
  }

  /** The answer did not reach the hub: the note is shown as it stood. */
  private unanswer(edit: Edit, why: string): void {
    this.optimistic.delete(edit.id);
    this.state = { ...this.state, edits: this.state.edits.map((other) => (other.id === edit.id ? edit : other)) };
    this.hooks.notify(why);
    this.refresh();
  }

  /** Sends an edit again after it failed. */
  async retry(id: string): Promise<void> {
    const edit = this.edit(id);
    if (!edit) return;
    this.reported.delete(id);
    this.picture(edit);
    this.putEdit({ ...edit, status: 'sent', result: undefined, updatedAt: Date.now() });
    this.refresh();
    await this.api.send([id]).catch(() => this.hooks.notify('Could not send. Is the dev server still running?'));
  }

  // ---- Before and after ----

  /**
   * Takes a picture of what a note is pinned to, as it is before an agent has the note.
   * What the agent makes of it cannot be shown beforehand, so this is what "before" will mean.
   */
  private picture(edit: Edit): void {
    if (edit.kind !== 'note' || edit.page !== this.page || edit.target.tag === PAGE_TAG) return;
    // A note that was answered has its picture: "before" stays what was there before the first answer.
    if (edit.thread?.length) return;
    // Found by what it reads now, not by where an earlier picture had it.
    this.looks.delete(edit.id);
    const block = this.findBlock(edit);
    let look: Look | null = null;
    try {
      look = block ? takeLook(block) : null;
    } catch {
      // A page that cannot be pictured is still a page a note can be sent from.
    }
    if (look && block) {
      const { elements } = this.elementsFor(edit);
      const index = elements.indexOf(block);
      if (index >= 0) Object.assign(look, { index, of: elements.length });
    }
    this.looks.set(edit.id, look);
    this.likeness.delete(edit.id);
    if (look) void this.api.saveLook(edit.id, look).catch(() => undefined);
  }

  /**
   * The picture taken of a note's element when the note was sent, once it is known. A page that was
   * loaded since, or another tab, asks the hub for it once, and the editor is told when it is there.
   */
  private lookOf(edit: Edit): Look | null {
    if (edit.kind !== 'note' || edit.status === 'pending' || edit.page !== this.page || edit.target.tag === PAGE_TAG) return null;
    if (!this.looks.has(edit.id)) {
      this.looks.set(edit.id, null);
      void this.api.look(edit.id).then((look) => {
        // One taken here in the meantime is the newer.
        if (!look || !this.edit(edit.id) || this.looks.get(edit.id)) return;
        this.looks.set(edit.id, look);
        this.hooks.changed();
      });
    }
    return this.looks.get(edit.id) ?? null;
  }

  /**
   * For a note the agent has finished: the picture taken when it was first sent, the element it is
   * pinned to, and whether that element looks different now. Null when there is no picture,
   * the element is not on the page, or it is not yet known; then the editor is told once it is.
   * A note that failed after an earlier answer has one too: the code may hold what was made before.
   */
  before(edit: Edit): Before | null {
    if (edit.status !== 'landed' && !(edit.status === 'failed' && edit.thread?.length)) return null;
    const look = this.lookOf(edit);
    const block = look ? this.findBlock(edit) : null;
    if (!look || !block?.isConnected) return null;
    const now = Date.now();
    let known = this.likeness.get(edit.id);
    if (!known || now - known.at > known.wait / 2) {
      let like = false;
      const started = performance.now();
      try {
        like = looksLike(block, look);
      } catch {
        // Not comparable: the picture is offered, and the person judges.
      }
      // Looking at a large element takes a while, and the page stands still meanwhile: it is looked at less often.
      known = { at: now, like, wait: Math.max(LOOK_AGAIN_MS, (performance.now() - started) * 20) };
      this.likeness.set(edit.id, known);
    }
    if (!known.like) return { look, block, state: 'changed' };
    // A page takes a change of the code without a word. Until it does, this is looked at again.
    this.later(`look:${edit.id}`, known.wait);
    return { look, block, state: now - edit.updatedAt < LOOK_GRACE_MS ? 'settling' : 'same' };
  }

  /**
   * The picture of a note's element and that element as it is now, as `before` finds them but without
   * comparing the two: comparing looks at every part of the element, which is slow on a large one, and
   * at the press of a button the picture is wanted at once.
   */
  pictureOf(edit: Edit): Pick<Before, 'look' | 'block'> | null {
    if (edit.status !== 'landed' && !(edit.status === 'failed' && edit.thread?.length)) return null;
    const look = this.lookOf(edit);
    const block = look ? this.findBlock(edit) : null;
    return look && block?.isConnected ? { look, block } : null;
  }

  /** Asks the agent to put back what an edit replaced. */
  async revert(id: string): Promise<void> {
    await this.api
      .revert(id, randomId())
      .catch(() => this.hooks.notify('Could not revert. Is the dev server still running?'));
  }

  requestVariations(request: VariationRequest): Promise<VariationRequest> {
    return this.api.requestVariations(request);
  }

  cancelVariations(id: string): void {
    this.state = { ...this.state, variations: this.state.variations.filter((request) => request.id !== id) };
    void this.api.cancelVariations(id).catch(() => undefined);
  }

  /** The text other wordings were asked for, when this page still shows it. */
  textFor(request: VariationRequest): Text | null {
    if (request.page !== this.page) return null;
    const words = normalize(request.text);
    const probe = { id: request.id, kind: 'text', page: request.page, target: request.target, before: request.text, after: request.text } as Edit;
    for (const element of this.elementsFor(probe).elements) {
      for (const node of directTextNodes(element)) if (normalize(this.truthOf(node)) === words) return node;
    }
    return null;
  }

  stopAgent(): void {
    void this.api.stopAgent().catch(() => this.hooks.notify('Could not reach the dev server.'));
  }

  /** Picks the model the dev server's Claude Code is asked for, how hard it thinks, or both. */
  setAgent(choice: { model?: string; effort?: string }): void {
    void this.api.setAgent(choice).catch(() => this.hooks.notify('Could not reach the dev server.'));
  }

  // ---- Keeping the page in step ----

  private save(edit: Edit): void {
    this.track(
      this.api.saveEdit(edit).catch(() => this.hooks.notify('Could not save the edit. Is the dev server still running?')),
    );
  }

  /** Remembers work that has to reach the hub before a send makes sense. */
  private track(task: Promise<unknown>): void {
    this.tasks.add(task);
    void task.finally(() => this.tasks.delete(task));
  }

  private putEdit(edit: Edit): void {
    this.optimistic.set(edit.id, { edit, at: Date.now() });
    this.tombstones.delete(edit.id);
    this.state = { ...this.state, edits: [...this.state.edits.filter((other) => other.id !== edit.id), edit] };
  }

  private dropEdit(id: string): void {
    this.looks.delete(id);
    this.likeness.delete(id);
    this.optimistic.delete(id);
    this.tombstones.set(id, Date.now());
    this.state = { ...this.state, edits: this.state.edits.filter((edit) => edit.id !== id) };
  }

  /** Stops showing an edit. With `restore`, texts go back to what the framework rendered. */
  private release(id: string, restore: boolean): void {
    this.flush();
    for (const [node, override] of this.overrides) {
      if (override.editId !== id) continue;
      // A text that shows something for a moment goes back to the framework's words once that moment is over.
      if (restore && this.trial.has(node)) this.trial.set(node, override.truth);
      else if (restore && node.isConnected) node.data = override.truth;
      this.overrides.delete(node);
    }
    const preview = this.previews.get(id);
    if (preview) {
      preview.clone.remove();
      this.previews.delete(id);
      const stillCovered = [...this.previews.values()].some((other) => other.block === preview.block);
      if (!stillCovered) preview.block.removeAttribute(HIDDEN_ATTR);
    }
    this.mirrors.delete(id);
    this.reported.delete(id);
    this.observer.takeRecords();
  }

  /**
   * Whether the editor may change an element yet. On a server-rendered page React
   * has to hydrate it first: markup that changed under React before that makes it
   * throw the page away and build it again. An element React has claimed carries
   * its fiber. One that never gets a fiber, such as markup React did not render,
   * is free once the page has settled.
   */
  /** Whether the editor may put a mark of its own on an element of the page yet. */
  settledFor(element: Element | null): boolean {
    return this.ready(element);
  }

  private ready(element: Element | null): boolean {
    if (!element) return false;
    if (hasFiber(element)) return true;
    const free = this.patient || (this.settled && !(element.closest(`[${STAMP_ATTR}]`) && this.reactRuns()));
    if (!free) this.later('ready', 150);
    return free;
  }

  /** Whether React renders this page: some element written in JSX carries a fiber. */
  private reactRuns(): boolean {
    if (this.reactSeen) return true;
    let checked = 0;
    for (const element of document.querySelectorAll(`[${STAMP_ATTR}]`)) {
      if (hasFiber(element)) return (this.reactSeen = true);
      if (++checked > 200) break;
    }
    return false;
  }

  /** Shows a text edit in every place fed by the same source. Returns how many places. */
  private applyText(edit: Edit): number {
    const nodes = this.locate(edit);
    this.flush();
    const before = normalize(edit.before);
    let count = 0;
    for (const node of nodes) {
      const override = this.overrides.get(node);
      if (this.trial.has(node)) {
        // Shows something else for a moment. What it goes back to afterwards is the edit.
        if (override) this.trial.set(node, edit.after);
        count++;
      } else if (override) {
        if (node.data !== edit.after) node.data = edit.after;
        count++;
      } else if (normalize(node.data) === before && this.ready(node.parentElement)) {
        this.overrides.set(node, { editId: edit.id, truth: node.data });
        node.data = edit.after;
        count++;
      }
    }
    this.observer.takeRecords();
    return count;
  }

  /** Handles framework updates that were queued before the editor writes to the page itself. */
  private flush(): void {
    const records = this.observer.takeRecords();
    if (records.length) this.observed(records);
  }

  private observed(records: MutationRecord[]): void {
    let foreign = false;
    for (const record of records) {
      if (inUi(record.target)) continue;
      if (cloneOf(record.target)) continue;
      // The editor's own element being put in place is not a change of the page.
      if (record.type === 'childList' && [...record.addedNodes, ...record.removedNodes].every((node) => inUi(node))) continue;
      foreign = true;
      if (record.type !== 'characterData') continue;
      const node = record.target as Text;
      this.trial.delete(node);
      const override = this.overrides.get(node);
      if (!override) continue;
      // The framework wrote to a text the editor had changed: the page now shows what the code says.
      this.overrides.delete(node);
      this.resolutions.delete(node);
      this.report(override.editId, node.data);
    }
    if (foreign) this.scheduleReconcile();
  }

  private scheduleReconcile(): void {
    if (this.reconcileTimer !== null) return;
    this.reconcileTimer = window.setTimeout(() => {
      this.reconcileTimer = null;
      this.refresh();
    }, 60);
  }

  /** Runs `reconcile` once after a delay, however often it is asked for under the same key. */
  private later(key: string, ms: number): void {
    if (this.timers.has(key)) return;
    this.timers.add(key);
    window.setTimeout(() => {
      this.timers.delete(key);
      this.refresh();
    }, Math.max(50, ms));
  }

  /** Tells the hub what the page really shows for an edit, once per distinct answer. */
  private report(id: string, shows: string, unchanged = false): void {
    const edit = this.edit(id);
    if (!edit || edit.status === 'pending' || edit.status === 'sent') return;
    const key = `${edit.status}:${unchanged}:${shows}`;
    if (this.reported.get(id) === key) return;
    this.reported.set(id, key);
    void this.api.observe(id, shows, unchanged).catch(() => undefined);
  }

  /**
   * Brings the page in line with the edits: shows the unfinished ones, removes
   * what is finished or gone, and reports what the page shows for the ones an agent has applied.
   */
  reconcile(): void {
    if (this.active) return;
    if (this.behind.size && this.catchUp()) return;
    const known = new Set(this.state.edits.map((edit) => edit.id));

    for (const [node, override] of [...this.overrides]) {
      if (!node.isConnected) this.overrides.delete(node);
      else if (!known.has(override.editId)) this.release(override.editId, true);
    }
    for (const id of [...this.previews.keys()]) {
      if (!known.has(id)) this.release(id, false);
    }

    for (const edit of this.pageEdits()) {
      if (edit.kind === 'text') this.reconcileText(edit);
      else if (edit.kind === 'block') this.reconcileBlock(edit);
    }
    this.observer.takeRecords();
  }

  /** True once the agent has said "done" for long enough that the page should have caught up. */
  private overdue(edit: Edit): boolean {
    if (!unproven(edit)) return false;
    const since = this.appliedSince.get(edit.id) ?? Date.now();
    const waited = Date.now() - since;
    if (waited < PEEK_AFTER_MS) {
      this.later(`peek:${edit.id}`, PEEK_AFTER_MS - waited + 50);
      return false;
    }
    // Not every page changes by itself: some read their content when the page is asked
    // for. So before this page is believed, look at what the server sends now.
    const recent = Date.now() - this.peekedAt < PEEK_EVERY_MS;
    if (waited < APPLIED_GRACE_MS) {
      if (!recent) this.peek();
      this.later(`applied:${edit.id}`, APPLIED_GRACE_MS - waited + 50);
      return false;
    }
    if (this.peeking) return false;
    if (!recent) {
      this.peek();
      return false;
    }
    return !this.behind.has(edit.id);
  }

  /** Asks the server for this page again and notes which applied edits it already holds. */
  private peek(): void {
    if (this.peeking) return;
    this.peeking = true;
    const done = (): void => {
      this.peeking = false;
      this.peekedAt = Date.now();
      this.refresh();
    };
    fetch(location.href, { headers: { accept: 'text/html' }, cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok || !(response.headers.get('content-type') ?? '').includes('text/html')) return;
        const fresh = new DOMParser().parseFromString(await response.text(), 'text/html');
        const reloaded = reloadedFor();
        for (const edit of this.pageEdits()) {
          if (unproven(edit) && !reloaded.has(edit.id) && this.serverShows(edit, fresh)) this.behind.add(edit.id);
        }
      })
      .catch(() => undefined)
      .then(done);
  }

  /** Whether the page the server sends now holds an edit that this page does not show. */
  private serverShows(edit: Edit, fresh: Document): boolean {
    const all = (root: ParentNode): HTMLElement[] => {
      try {
        return [...root.querySelectorAll<HTMLElement>(edit.target.tag)];
      } catch {
        return [];
      }
    };
    const there = all(fresh);
    const here = all(document).filter((element) => !inUi(element) && !cloneOf(element));
    const before = normalize(edit.before);
    const after = normalize(edit.after);
    // How many elements read a given way: in the fresh page, and in this one as the framework rendered it.
    const thereWith = (words: string): number => there.filter((element) => normalize(wordsOf(element)) === words).length;
    const hereWith = (words: string): number => here.filter((element) => normalize(this.truthText(element)) === words).length;
    switch (edit.kind) {
      case 'text': {
        const count = (elements: HTMLElement[], read: (node: Text) => string): number =>
          elements.filter((element) => directTextNodes(element).some((node) => normalize(read(node)) === after)).length;
        return count(there, (node) => node.data) > count(here, (node) => this.truthOf(node));
      }
      case 'block':
        if (before !== after) return thereWith(after) > hereWith(after);
        // Only the formatting changed: the words are the same and the markup is not.
        return there.some(
          (element) =>
            normalize(wordsOf(element)) === after && withoutStamps(cleanHtml(element)) !== withoutStamps(edit.beforeHtml ?? ''),
        );
      default:
        return false;
    }
  }

  /** Loads the page again, once for each edit, because the server has what this page does not show. */
  private catchUp(): boolean {
    const reloaded = reloadedFor();
    const waiting = [...this.behind].filter((id) => !reloaded.has(id) && unproven(this.edit(id)));
    this.behind.clear();
    if (!waiting.length) return false;
    try {
      // Every edit that is waiting on this page is covered by the one reload.
      for (const edit of this.pageEdits()) if (unproven(edit)) reloaded.add(edit.id);
      sessionStorage.setItem(RELOADED_KEY, JSON.stringify([...reloaded].slice(-200)));
    } catch {
      // Without a place to remember it, a reload could repeat for ever. Leave the page as it is.
      return false;
    }
    location.reload();
    return true;
  }

  private reconcileText(edit: Edit): void {
    if (edit.status === 'failed' || edit.status === 'mismatch') {
      this.release(edit.id, true);
      return;
    }
    if (SHOWN.has(edit.status) || unproven(edit)) {
      const shown = this.applyText(edit);
      void this.widen(edit);
      if (edit.status === 'pending' || edit.status === 'sent') return;
      // An agent has it, or the code is said to hold it. A text that reads the new way by itself is the proof.
      const after = normalize(edit.after);
      for (const node of this.locate(edit)) {
        if (!this.overrides.has(node) && normalize(node.data) === after) this.report(edit.id, node.data);
      }
      if (shown > 0 && this.overdue(edit)) {
        // The code is said to hold it, but the framework never rendered the new text.
        this.release(edit.id, true);
        this.report(edit.id, edit.before);
      }
      return;
    }
    // Landed. Texts the framework has not rewritten are still showing the edit by hand.
    const held = [...this.overrides.values()].some((override) => override.editId === edit.id);
    if (!held || edit.confirmedBy !== 'page') return;
    const left = LANDED_GRACE_MS - (Date.now() - edit.updatedAt);
    if (left <= 0) this.release(edit.id, true);
    else this.later(`landed:${edit.id}`, left + 50);
  }

  private reconcileBlock(edit: Edit): void {
    const preview = this.previews.get(edit.id);
    if (!SHOWN.has(edit.status)) {
      if (preview) this.release(edit.id, false);
      return;
    }
    const kept = preview?.block.isConnected ? preview.block : null;
    const block = kept ? (this.reused(edit, kept) && this.movedTo(kept, wordsFor(edit))) || kept : this.findBlock(edit);
    if (!block) {
      if (preview) this.release(edit.id, false);
      return;
    }
    const inHand = edit.status === 'working' || edit.status === 'applied';
    const text = normalize(this.truthText(block));
    const changed = withoutStamps(this.truthHtml(block)) !== withoutStamps(edit.beforeHtml ?? '');
    if (inHand && changed && text === normalize(edit.after)) {
      this.release(edit.id, false);
      this.report(edit.id, text);
      return;
    }
    if (!preview || !preview.clone.isConnected || preview.block !== block) {
      if (preview) this.release(edit.id, false);
      if (!this.ready(block)) return;
      const clone = copyOf(block);
      fillPreview(clone, edit.afterHtml ?? '');
      block.after(clone);
      block.setAttribute(HIDDEN_ATTR, '');
      this.previews.set(edit.id, { block, clone });
    }
    if (this.overdue(edit)) {
      this.release(edit.id, false);
      // The same words do not mean the edit is there: it may have changed only the formatting.
      this.report(edit.id, text, !changed);
    }
  }

}

/** The edits this tab has already reloaded the page for. */
function reloadedFor(): Set<string> {
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem(RELOADED_KEY) ?? '[]');
    return new Set(Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

/** The words an edit's block shows: before the edit and after it. */
function wordsFor(edit: Edit): string[] {
  return [normalize(edit.before), normalize(edit.after)].filter(Boolean);
}

function makeLock(kind: 'data' | 'mixed'): HTMLElement {
  const lock = document.createElement('span');
  lock.setAttribute(LOCKED_ATTR, kind);
  lock.contentEditable = 'false';
  return lock;
}

/** Wraps a whole text of the copy so it cannot be typed into. */
function lockWhole(atom: Atom, kind: 'data' | 'mixed'): void {
  const wrap = (text: Text): HTMLElement => {
    const lock = makeLock(kind);
    text.replaceWith(lock);
    lock.append(text);
    return lock;
  };
  if (!atom.copy) return;
  if (atom.copy.data !== atom.shown) atom.copy.data = atom.shown;
  atom.lock = wrap(atom.copy);
  if (atom.pristine) wrap(atom.pristine);
  atom.kind = 'data';
}

/**
 * Splits a text of the copy into the words that are written in the code, which
 * stay editable, and the data between them, which is locked. Returns false when
 * the parts do not add up to the text.
 */
function lockParts(atom: Atom, parts: TextPart[]): boolean {
  if (!atom.copy) return false;
  const trimmed = atom.truth.trim();
  if (parts.map((part) => part.text).join('') !== trimmed || !parts.some((part) => part.fixed)) return false;
  const lead = atom.truth.slice(0, atom.truth.indexOf(trimmed));
  const trail = atom.truth.slice(lead.length + trimmed.length);
  const pieces = parts.map((part) => ({ ...part }));
  if (lead) {
    if (pieces[0].fixed) pieces[0].text = lead + pieces[0].text;
    else pieces.unshift({ text: lead, fixed: true });
  }
  if (trail) {
    const last = pieces[pieces.length - 1];
    if (last.fixed) last.text += trail;
    else pieces.push({ text: trail, fixed: true });
  }

  const shown = atom.shown === atom.truth ? pieces.map((piece) => piece.text) : splitByData(atom.shown, pieces);
  if (!shown) return false;

  const build = (target: Text, texts: string[]): (HTMLElement | undefined)[] => {
    const nodes: Node[] = [];
    const locks = pieces.map((piece, index) => {
      if (piece.fixed) {
        nodes.push(document.createTextNode(texts[index]));
        return undefined;
      }
      const lock = makeLock('data');
      lock.textContent = piece.text;
      nodes.push(lock);
      return lock;
    });
    target.replaceWith(...nodes);
    return locks;
  };
  const locks = build(atom.copy, shown);
  if (atom.pristine) build(atom.pristine, pieces.map((piece) => piece.text));
  atom.pieces = pieces.map((piece, index) => ({ fixed: piece.fixed, text: piece.text, shown: shown[index], lock: locks[index] }));
  atom.copy = null;
  atom.pristine = null;
  atom.kind = 'mixed';
  return true;
}

/** Finds what each piece of a mixed text shows now, given that the data in it has not changed. */
function splitByData(shown: string, pieces: TextPart[]): string[] | null {
  const result: string[] = [];
  let position = 0;
  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i];
    if (!piece.fixed) {
      if (!shown.startsWith(piece.text, position)) return null;
      result.push(piece.text);
      position += piece.text.length;
      continue;
    }
    const next = pieces.slice(i + 1).find((other) => !other.fixed);
    const end = next ? shown.indexOf(next.text, position) : shown.length;
    if (end < 0) return null;
    result.push(shown.slice(position, end));
    position = end;
  }
  return result;
}

type Token = { lock: HTMLElement; text: string } | { atom: Atom; piece: number; shown: string };

/**
 * Compares the copy with the block it was made from, text run by text run.
 * Returns the texts that were retyped, or null when the change cannot be told
 * as retyped texts and has to be handed over as a changed block.
 */
function textChanges(active: ActiveEdit, layout: Layout): Change[] | null {
  const runs = layout.runs.filter((_, index) => layout.visible[index]);
  if (!active.runs || runs.length !== active.runs.length) return null;
  const changes: Change[] = [];

  for (let i = 0; i < runs.length; i++) {
    const tokens: Token[] = [];
    for (const atom of active.runs[i]) {
      if (atom.kind === 'data') {
        if (!atom.lock) return null;
        tokens.push({ lock: atom.lock, text: atom.truth });
      } else if (atom.kind === 'mixed' && atom.pieces) {
        atom.pieces.forEach((piece, index) =>
          tokens.push(piece.lock ? { lock: piece.lock, text: piece.text } : { atom, piece: index, shown: piece.shown }),
        );
      } else {
        tokens.push({ atom, piece: -1, shown: atom.shown });
      }
    }

    // What the copy holds now: typed text between the locks.
    const typed: string[] = [''];
    const locks: HTMLElement[] = [];
    for (const item of runs[i]) {
      if (item instanceof HTMLElement) {
        locks.push(item);
        typed.push('');
      } else {
        typed[typed.length - 1] += item.data;
      }
    }
    const expected = tokens.filter((token): token is { lock: HTMLElement; text: string } => 'lock' in token);
    if (locks.length !== expected.length) return null;
    if (locks.some((lock, index) => lock !== expected[index].lock || lock.textContent !== expected[index].text)) return null;

    const stretches: Exclude<Token, { lock: HTMLElement }>[][] = [[]];
    for (const token of tokens) {
      if ('lock' in token) stretches.push([]);
      else stretches[stretches.length - 1].push(token);
    }

    const retyped = new Map<Atom, Map<number, string>>();
    for (let k = 0; k < typed.length; k++) {
      const text = typed[k].replace(/ /g, ' ');
      const stretch = stretches[k];
      if (normalize(text) === normalize(stretch.map((token) => token.shown).join(''))) continue;
      // Words typed where none were, or across two separate texts, or a text emptied out.
      if (stretch.length !== 1 || !normalize(text)) return null;
      const token = stretch[0];
      const pieces = retyped.get(token.atom) ?? new Map<number, string>();
      pieces.set(token.piece, token.piece < 0 ? text : keepEdgeSpace(token.shown, text));
      retyped.set(token.atom, pieces);
    }
    for (const [atom, pieces] of retyped) {
      const after =
        atom.kind === 'mixed' && atom.pieces
          ? atom.pieces.map((piece, index) => pieces.get(index) ?? (piece.lock ? piece.text : piece.shown)).join('')
          : (pieces.get(-1) ?? atom.shown);
      changes.push({ atom, after });
    }
  }
  return changes;
}

function fillPreview(clone: HTMLElement, html: string): void {
  const template = document.createElement('template');
  template.innerHTML = html;
  const source = template.content.firstElementChild;
  if (!source) return;
  for (const data of [...source.querySelectorAll('lw-data')]) data.replaceWith(...data.childNodes);
  clone.replaceChildren(...source.childNodes);
}

function unlock(root: Element): void {
  for (const locked of [...root.querySelectorAll(`[${LOCKED_ATTR}]`)]) locked.replaceWith(...locked.childNodes);
  root.normalize();
}

/** Keeps the spaces at the ends of the original text, which join it to its neighbours. */
function keepEdgeSpace(before: string, typed: string): string {
  const lead = /^\s*/.exec(before)?.[0] ?? '';
  const trail = /\s*$/.exec(before)?.[0] ?? '';
  return lead + typed.trim() + trail;
}
