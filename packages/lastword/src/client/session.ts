import { type Edit, type EditTarget, type HubState, type Look, PAGE_TAG, type Resolution, type VariationRequest, aboutPage } from '../shared/protocol.js';
import type { HubClient } from './api.js';
import {
  CLONE_ATTR,
  DATA_TAG,
  HIDDEN_ATTR,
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
  pagesOwn,
  placeCaret,
  randomId,
  sameChain,
  semanticize,
  stampFile,
  textNodesIn,
  withoutStamps,
  wordsOf,
} from './dom.js';
import { compareLook, takeLook } from './look.js';
import { type Taken, toUpload } from './record.js';
import { type Atom, type Change, atomsOf, keepEdgeSpace, lockAtom, textChanges, unlock } from './retype.js';
import { Shots } from './shots.js';
import { type SetAside, putBack, setUnseenAside } from './unseen.js';

/** A text node that shows an edit instead of what the framework last rendered. */
interface Override {
  editId: string;
  /** What the framework rendered: the text as it is in source. */
  truth: string;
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

/** A change made here, shown over what the hub says until the hub has it. */
interface Unechoed {
  edit: Edit;
  /** When the hub took it. A moment later what the hub says is what stands; before that, never. */
  takenAt?: number;
  /** Saves it once more, for one the hub could not be given. */
  saveAgain?: () => void;
}

/** A copy that stands in for a block until the code catches up. */
interface Preview {
  /** The framework's block. */
  block: HTMLElement;
  clone: HTMLElement;
}

export interface SessionHooks {
  /** Something visible changed: edits, statuses, or where they sit on the page. */
  changed(): void;
  notify(message: string): void;
  /** Whether the page can be loaded again now: nothing the person has begun would be lost. */
  mayReload(): boolean;
}

/** What a person is told when a request to the hub got no answer. */
export const UNREACHABLE = 'Could not reach the dev server.';

/** Statuses in which an edit can still be retyped or thrown away without asking the agent. */
const REPLACEABLE = new Set<Edit['status']>(['pending', 'sent', 'failed', 'mismatch']);
/** Statuses in which the page shows an edit by writing it in itself, since the framework does not show it yet. */
const SHOWN = new Set<Edit['status']>(['pending', 'sent', 'working', 'applied']);
/** Whether an agent has an edit in hand: what it touches cannot be retyped until the agent is done. */
export const inHand = (edit: Edit): boolean => edit.status === 'working' || edit.status === 'applied';
/** Whether an edit did not work out. Retyping its text starts it over. */
const gaveUp = (edit: Edit): boolean => edit.status === 'failed' || edit.status === 'mismatch';
/**
 * Whether the code is said to hold an edit while this page has yet to show it by itself:
 * an agent reported it done, the hub found its words in the code, or Last Word wrote it into
 * the file. Either way the page is the proof, and the edit is watched until the framework
 * renders the new text. Words found in the code may be another copy of them, in another place.
 */
const unproven = (edit: Edit | undefined): boolean =>
  !!edit && (edit.status === 'applied' || (edit.status === 'landed' && edit.confirmedBy === 'source'));
/** How long the page waits for a code change to show after the code is said to hold it (`unproven`). */
const APPLIED_GRACE_MS = 8000;
/** How long the page is given to change by itself before the server is asked what it sends now. */
const FETCH_AFTER_MS = 2500;
/** The page is fetched from the server again at most this often while an edit waits to show. */
const FETCH_EVERY_MS = 3000;
/** How long until a page that could not be loaded again, since the person was writing something, tries once more. */
const RELOAD_AGAIN_MS = 1000;
/** Where the edits this page was already reloaded for are remembered, so it happens once for each. */
const RELOADED_KEY = 'lastword:reloaded';
/** Where the name of this tab is while no page is open in it. */
const TAB_KEY = 'lastword:tab';
/** How long a mirrored text may keep showing an edit after the edit landed elsewhere on the page. */
const LANDED_GRACE_MS = 3000;
/**
 * How long a change the hub took is shown over what the hub says while it has yet to echo it, and how
 * long an edit thrown away here stays away while the hub may still list it.
 */
const ECHO_WAIT_MS = 5000;
/** How long after the agent reports a note done the page is given to show the change, before it is said to look as before. */
const LOOK_GRACE_MS = 4000;
/** How often an element that looks as before is looked at again, while its card is open. */
const LOOK_AGAIN_MS = 2000;
/** After loading, how long React is given to hydrate what it hydrates at once. */
const SETTLE_MS = 1200;
/** After loading, how long until an element React has still not claimed is taken never to be claimed. */
const PATIENT_MS = 6000;
/** How often the page is searched again for other places that show an edit's text. */
const WIDEN_EVERY_MS = 2000;
/** A framework writes in bursts: the page is brought in line once a burst is over. */
const BURST_MS = 60;
/** How much of an element's words a note keeps, to find the element again by them. */
const NOTE_WORDS = 400;
/** How many elements of a kind from one file a note counts its element among, and how much of each one's words it keeps. */
const MOST_AMONG = 30;
const AMONG_WORDS = 60;

/** How the element of a finished note compares with the picture taken of it when the note was sent. */
export interface Before {
  look: Look;
  /** The element as it is on the page now. */
  block: HTMLElement;
  /**
   * - `changed`: it looks different now. The picture is worth showing.
   * - `same`: it looks exactly as it did. Either the change is not one to be seen here, or the page has not taken it.
   * - `settling`: it looks as it did, and the agent finished a moment ago: the page may be about to change.
   * - `moved`: it looks as it did at rest, and its transitions or animations are not what they were.
   */
  state: 'changed' | 'same' | 'settling' | 'moved';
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
  /** Block edits, each shown by a copy that stands in for its block. */
  private previews = new Map<string, Preview>();
  /** Texts elsewhere on the page that come from the same place in source as an edit. */
  private mirrors = new Map<string, Set<Text>>();
  /** Where each text node comes from, as the hub answered, with what it was asked: an app may give the node other words, or its code may move. */
  private resolutions = new WeakMap<Text, { text: string; stamp: string | null; resolution: Resolution }>();
  /** What the hub was last told the page shows for each edit, so that the same is not told twice. */
  private reported = new Map<string, string>();
  /** Since when each edit has been `unproven`. */
  private unprovenSince = new Map<string, number>();
  /** Edits the server already sends in the page, while this page still shows the old version. */
  private behind = new Set<string>();
  private fetching = false;
  private fetchedAt = 0;
  /** When the page was last searched for other places that show each edit's text. */
  private widenedAt = new Map<string, number>();
  /** Changes made here that the hub has not echoed back yet. */
  private optimistic = new Map<string, Unechoed>();
  /** Edits thrown away here, with when: the hub may list them a moment longer, and they are not shown again meanwhile. */
  private discardedAt = new Map<string, number>();
  /**
   * Texts that show something for a moment without anything being recorded: a wording tried on, or the
   * words an edit replaced while "Hold to see before" is held. Each with what it showed before, to go back to.
   */
  private trial = new Map<Text, string>();
  /** The keys of `later` calls that are waiting. */
  private timers = new Set<string>();
  /** Saves and lookups still on their way to the hub. A send waits for them. */
  private tasks = new Set<Promise<unknown>>();
  /** The page has loaded and had a moment: what React was going to hydrate at once, it has. */
  private settled = false;
  /** Long enough after loading that an element React has still not claimed is not going to be. */
  private patient = false;
  /** React has been seen rendering this page. Once seen, it is not looked for again. */
  private reactSeen = false;
  private observer: MutationObserver;
  /**
   * How the element of each note looked when the note was sent, by the note, and how each of its versions looked
   * (`lookKey`), with when that one was taken. Without a picture when it is on its way (`asking`), did not come, or
   * there is none: it is then asked for again when the person looks for it again (`lookAgain`).
   */
  private looks = new Map<string, { look: Look | null; asking?: boolean; at?: number }>();
  /**
   * Whether an element still looks like its picture, as last compared. Comparing takes a moment, so it is not
   * done on every redraw: `wait` is how long until it is done again, longer for an element that is slow to compare.
   */
  private likeness = new Map<string, { at: number; like: boolean; moved: boolean; wait: number }>();
  /** The element each note with versions was last found on. A version may give it other words and move it in the code. */
  private noteBlocks = new Map<string, HTMLElement>();
  /** Takes the picture of each version of a note while the code holds it. */
  private readonly shots: Shots;

  constructor(
    private readonly api: HubClient,
    private readonly hooks: SessionHooks,
  ) {
    this.observer = new MutationObserver((records) => this.observed(records));
    this.observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true });
    this.shots = new Shots(
      api,
      (edit) => this.findBlock(edit),
      (edit) => this.lookOf(edit),
      (id) => this.edit(id),
    );
    const settle = (): void => {
      window.setTimeout(() => {
        this.settled = true;
        this.refresh();
      }, SETTLE_MS);
      window.setTimeout(() => {
        this.patient = true;
        this.refresh();
      }, PATIENT_MS);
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
    for (const [id, at] of this.discardedAt) {
      if (!remoteIds.has(id) || now - at > ECHO_WAIT_MS) this.discardedAt.delete(id);
    }
    let edits = remote.edits.filter((edit) => !this.discardedAt.has(edit.id));
    for (const [id, local] of this.optimistic) {
      const theirs = remote.edits.find((edit) => edit.id === id);
      if ((theirs && theirs.updatedAt >= local.edit.updatedAt) || (local.takenAt && now - local.takenAt > ECHO_WAIT_MS)) {
        this.optimistic.delete(id);
        continue;
      }
      edits = edits.filter((edit) => edit.id !== id);
      edits.push(local.edit);
    }
    edits.sort((a, b) => a.createdAt - b.createdAt);
    for (const edit of edits) {
      if (unproven(edit)) {
        if (!this.unprovenSince.has(edit.id)) this.unprovenSince.set(edit.id, now);
      } else {
        this.unprovenSince.delete(edit.id);
      }
    }
    this.state = { ...remote, edits };
    if (!this.online) {
      // A hub that is back is given what it could not take while it was away, and may have the pictures it could not give.
      this.saveUnsaved();
      this.lookAgain();
    }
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
    this.shots.update(this.pageEdits());
    this.forgetVersions();
    // A page that moved on to another page of the app has left the version it tried.
    for (const edit of this.state.edits) if (this.triesHere(edit) && edit.page !== this.page) void this.tryVersion(edit.id, 0);
    this.hooks.changed();
  }

  /** Lets go of the pictures and elements kept for notes' versions that are gone. */
  private forgetVersions(): void {
    for (const key of this.looks.keys()) {
      const [id, number] = key.split(':');
      if (number && !this.edit(id)?.versions) this.looks.delete(key);
    }
    for (const [id, block] of this.noteBlocks) if (!this.edit(id)?.versions || !block.isConnected) this.noteBlocks.delete(id);
  }

  // ---- Looking things up ----

  /** The stamps of an element and of everything that rendered it, nearest first. */
  private fullChain(element: Element): string[] {
    const chain = chainOf(element);
    const own = element.getAttribute(STAMP_ATTR);
    return own && chain[0] !== own ? [own, ...chain] : chain;
  }

  /** Where an element was written (`parent`, when it carries a stamp of its own), and what rendered it. */
  private stampsOf(element: Element): Pick<EditTarget, 'parent' | 'callers'> {
    const chain = this.fullChain(element);
    const own = element.getAttribute(STAMP_ATTR) ?? undefined;
    return { parent: own, callers: own ? chain.slice(1) : chain };
  }

  targetOf(element: Element): EditTarget {
    return {
      ...this.stampsOf(element),
      tag: element.localName,
      context: contextFor(element, (heading) => this.truthText(heading)),
    };
  }

  /** Asks the hub where each text node comes from. Answers are remembered per node. */
  async resolve(nodes: Text[]): Promise<Map<Text, Resolution>> {
    const unknown = nodes.filter((node) => !this.known(node) && node.parentElement);
    if (unknown.length) {
      const items = unknown.map((node) => ({ text: this.truthOf(node), ...this.stampsOf(node.parentElement as Element) }));
      try {
        const answers = await this.api.resolve(items);
        unknown.forEach((node, index) => this.learn(node, items[index].text, answers[index]));
      } catch {
        // Without the hub nothing is known; the nodes stay unresolved and editable.
      }
    }
    const result = new Map<Text, Resolution>();
    for (const node of nodes) {
      const resolution = this.known(node);
      if (resolution) result.set(node, resolution);
    }
    return result;
  }

  /** What is already known about a text node, without asking. */
  known(node: Text): Resolution | undefined {
    const known = this.resolutions.get(node);
    return known && known.text === this.truthOf(node) && known.stamp === stampOver(node) ? known.resolution : undefined;
  }

  private learn(node: Text, text: string, resolution: Resolution): void {
    this.resolutions.set(node, { text, stamp: stampOver(node), resolution });
  }

  /** The text the framework last rendered into a node, whatever the page shows now. */
  private truthOf(node: Text): string {
    const tried = this.trial.get(node);
    if (tried !== undefined && !this.overrides.has(node)) return tried;
    return this.overrides.get(node)?.truth ?? node.data;
  }

  /** An edit the agent has in hand that touches a block. Such a block cannot be edited until the agent is done. */
  busy(block: HTMLElement): Edit | null {
    const held = (id: string): Edit | null => {
      const edit = this.edit(id);
      return edit && inHand(edit) ? edit : null;
    };
    for (const [node, override] of this.overrides) {
      const edit = block.contains(node) ? held(override.editId) : null;
      if (edit) return edit;
    }
    for (const [id, preview] of this.previews) {
      const edit = preview.clone === block || preview.clone.contains(block) ? held(id) : null;
      if (edit) return edit;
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

  /**
   * Where an edit's elements may be, from the stamps it was made with. `exact` means every one of them matches;
   * `loose` means the element's own no longer does.
   */
  private elementsFor(target: EditTarget): { elements: HTMLElement[]; loose: boolean; exact?: boolean } {
    const { parent, callers, tag } = target;
    if (!parent) return { elements: this.unstamped(tag, callers), loose: true };
    const wanted = [parent, ...callers];
    const stamped = elementsWithStamp(parent);
    const exact = stamped.filter((element) => sameChain(this.fullChain(element), wanted));
    if (exact.length) return { elements: exact, loose: false, exact: true };
    // Lines that moved may have put another element at the place: one of another kind is not it.
    const same = stamped.filter((element) => element.localName === tag);
    if (same.length) return { elements: same, loose: false };
    // The code changed and lines moved. Look at every element of the same kind from the same file.
    return { elements: this.kindIn(stampFile(parent), tag), loose: true };
  }

  /** The elements of a kind that a file put on the page, in the page's order. */
  private kindIn(file: string, tag: string): HTMLElement[] {
    return queryAll(document, `${tag}[${STAMP_ATTR}^="${escapeAttribute(file)}:"]`).filter((element) => !cloneOf(element) && !inUi(element));
  }

  /** The first words of an element, by which it is known again among the others of its kind. */
  private firstWords(element: Element): string {
    return normalize(this.truthText(element)).slice(0, AMONG_WORDS);
  }

  /** Where a note's element stands among the elements of its kind from its file (`EditTarget.among`), when they are few enough. */
  private amongOf(element: HTMLElement): EditTarget['among'] {
    const own = element.getAttribute(STAMP_ATTR);
    if (!own) return undefined;
    const kind = this.kindIn(stampFile(own), element.localName);
    const at = kind.indexOf(element);
    if (at < 0 || kind.length > MOST_AMONG) return undefined;
    return { at, of: kind.length, words: kind.map((one) => this.firstWords(one)) };
  }

  /**
   * The element in a note's place among its kind, which is the note's element though its places and words have
   * changed: there are as many of its kind as when the note was made, and every other one reads as it did, but
   * for one that holds it or that it holds, whose words are partly its own. Null when that is not so.
   */
  private placed(target: EditTarget): HTMLElement | null {
    const { among, parent, tag } = target;
    if (!among || !parent) return null;
    const kind = this.kindIn(stampFile(parent), tag);
    const element = kind.length === among.of ? kind[among.at] : undefined;
    if (!element) return null;
    const others = kind.every((other, index) => other === element || other.contains(element) || element.contains(other) || this.firstWords(other) === among.words[index]);
    return others ? element : null;
  }

  /**
   * Elements without a stamp of their own, which is what a Markdown file renders:
   * every element of that kind that the same components put on the page.
   */
  private unstamped(tag: string, callers: string[]): HTMLElement[] {
    return queryAll(document, `${tag}:not([${STAMP_ATTR}])`).filter(
      (element) => !inUi(element) && !cloneOf(element) && sameChain(this.fullChain(element), callers),
    );
  }

  /** The one element a text was retyped in, when its stamps still find exactly that one. */
  private elementOf(edit: Edit): HTMLElement | null {
    const { elements, loose } = this.elementsFor(edit.target);
    return !loose && elements.length === 1 ? elements[0] : null;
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
    for (const element of this.elementsFor(edit.target).elements) {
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
    if (aboutPage(edit)) return [];
    const preview = this.previews.get(edit.id);
    if (preview?.clone.isConnected) return [preview.clone];
    if (edit.kind === 'text') {
      const nodes = this.locate(edit);
      if (nodes.length) return nodes.filter((node) => !hiddenBlock(node));
      // Neither wording is on the page, as when the code under the text was changed by hand: its element carries the marker.
      const element = this.elementOf(edit);
      return element && !element.closest(`[${HIDDEN_ATTR}]`) ? [element] : [];
    }
    const block = this.findBlock(edit);
    if (!block) return [];
    // A block the person retyped is shown by its copy, and so is what is pinned to it.
    if (block.hasAttribute(HIDDEN_ATTR)) {
      for (const other of this.previews.values()) if (other.block === block && other.clone.isConnected) return [other.clone];
    }
    return [block];
  }

  /**
   * The framework's block a block-level edit or a note points at. While versions of a note are built, its element
   * may lose the words and the place in the code it is found by: React keeps the same element across such a change,
   * so the one it was last found on stands in.
   */
  private findBlock(edit: Edit): HTMLElement | null {
    const found = this.lookUpBlock(edit);
    if (!edit.versions) return found;
    if (found) this.noteBlocks.set(edit.id, found);
    const kept = this.noteBlocks.get(edit.id);
    return found ?? (kept?.isConnected ? kept : null);
  }

  private lookUpBlock(edit: Edit): HTMLElement | null {
    const { elements, loose, exact } = this.elementsFor(edit.target);
    if (!elements.length) return null;
    const wanted = wordsFor(edit);
    const matches = (element: HTMLElement): boolean =>
      wanted.includes(edit.kind === 'note' ? this.noteWords(element) : normalize(this.truthText(element)));
    const { among } = edit.target;
    if (exact || !among) {
      const match = elements.find(matches);
      if (match) return match;
      if (!loose && elements.length === 1) return elements[0];
      // An agent's change may have given it other words. Among as many elements as there were, it is the one in the same
      // place: among those of its kind in its file, when the others read as they did, or else among those written at
      // its place in the code, the cards of one list.
      const placed = this.placed(edit.target);
      if (placed) return placed;
      const was = this.lookOf(edit);
      return was && was.of === elements.length && was.index !== undefined ? (elements[was.index] ?? null) : null;
    }
    // Its places no longer all match: the code changed, and lines moved. Another element may be at its own place now,
    // so the note goes on the one element that has its words, or else on the one in its place among its kind.
    const matching = elements.filter(matches);
    if (matching.length === 1) return matching[0];
    const placed = this.placed(edit.target);
    if (placed && (!matching.length || matching.includes(placed))) return placed;
    return matching[0] ?? null;
  }

  /**
   * Whether an element the editor holds for an edit no longer shows that edit's
   * block. While the agent's change comes in, the framework may keep an element
   * and give it the words of its neighbour: a list that loses one item and gains
   * another keeps every element it had.
   */
  private reused(edit: Edit, block: HTMLElement): boolean {
    if (!inHand(edit)) return false;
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

  /** The words a note keeps of the element it is pinned to. */
  private noteWords(block: Element): string {
    return normalize(this.truthText(block)).slice(0, NOTE_WORDS);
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

  /** The block edit whose copy is this element or holds it, with its preview. */
  private previewOf(element: Element): [string, Preview] | null {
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
    const copy = layoutOf(clone);
    const runs = atomsOf(layoutOf(block), copy, layoutOf(pristine), (node) => this.truthOf(node));

    standIn(block, clone);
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
      if (resolution && atom.copy?.isConnected && lockAtom(atom, resolution)) locked = true;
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
      standDown(active.block, active.clone);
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
      const changes = layout.shape === active.shape ? textChanges(active.runs, layout) : null;
      if (changes) this.commitText(active, changes);
      else this.commitBlock(active);
    }
    this.refresh();
  }

  /** The structure is unchanged: each retyped text becomes its own edit. */
  private commitText(active: ActiveEdit, changes: Change[]): void {
    standDown(active.block, active.clone);
    for (const change of changes) this.setTextEdit(change.atom.original, change.after);
  }

  /** The structure changed: the whole block becomes one edit, shown by the copy. */
  private commitBlock(active: ActiveEdit): void {
    const beforeHtml = active.pristine ? cleanHtml(active.pristine) : this.truthHtml(active.block);
    const afterHtml = cleanHtml(active.clone);
    if (afterHtml === beforeHtml) {
      standDown(active.block, active.clone);
      return;
    }
    const seen = wordsOf(active.clone, undefined, (element) => element.hasAttribute(UNSEEN_ATTR));
    if (!normalize(seen) && normalize(this.truthText(active.block))) {
      // Every word that is seen was removed. Taking an element out is not a change of words: that is what a note is for.
      standDown(active.block, active.clone);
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
      if (other.kind !== 'text' || !gaveUp(other)) continue;
      if (this.locate(other).includes(node)) this.discard(other.id);
    }

    const reuse = previous && REPLACEABLE.has(previous.status) ? previous : undefined;
    if (existing && !reuse) this.release(existing.editId, true);
    const resolution = this.known(node);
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

    this.writing(() => {
      this.overrides.set(node, { editId: edit.id, truth });
      this.trial.delete(node);
      node.data = edit.after;
    });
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
        this.learn(node, edit.before, resolution);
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
    if (!force && now - (this.widenedAt.get(edit.id) ?? 0) < WIDEN_EVERY_MS) return;
    this.widenedAt.set(edit.id, now);

    const before = normalize(edit.before);
    const known = new Set(this.locate(edit));
    const candidates = textNodesIn(document.body).filter(
      (node) => normalize(node.data) === before && !known.has(node) && !this.overrides.has(node) && !inUi(node) && !cloneOf(node),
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
   * `versions` is how many versions of the element it asks for, if it does.
   * `clip` is what the person recorded of the page for it: null takes away the clip it had, and nothing leaves it.
   */
  setNote(block: HTMLElement | null, note: string, existingId?: string, quote?: string, versions?: number, clip?: Taken | null): string {
    const previous = existingId ? this.edit(existingId) : undefined;
    const target = block ? (this.previewOf(block)?.[1].block ?? block) : null;
    const now = Date.now();
    const edit: Edit = {
      id: previous?.id ?? randomId(),
      kind: 'note',
      page: previous?.page ?? this.page,
      target: previous?.target ?? (target ? { ...this.targetOf(target), among: this.amongOf(target) } : { callers: [], tag: PAGE_TAG }),
      before: previous?.before ?? (target ? this.noteWords(target) : ''),
      after: '',
      note,
      quote: previous?.quote ?? (quote ? normalize(quote).slice(0, NOTE_WORDS) : undefined),
      // Asked for: how many. The hub keeps what becomes of them.
      versions: versions && block ? { count: versions, list: [] } : undefined,
      reach: 0,
      status: 'pending',
      clip: clip === undefined ? previous?.clip : undefined,
      createdAt: previous?.createdAt ?? now,
      updatedAt: now,
    };
    this.putEdit(edit);
    // The clip goes once the note is there to take it, and before a send: a send waits for it.
    const upload = clip && toUpload(clip);
    this.save(edit, () => {
      if (clip === null) return this.api.removeClip(edit.id);
      return upload ? upload.then((pictures) => this.api.saveClip(edit.id, pictures)) : Promise.resolve();
    });
    this.hooks.changed();
    return edit.id;
  }

  /**
   * Where something on the page is written, as `file:line:column`, for opening it
   * in a code editor. Null when the page does not know, as for data.
   */
  placeOf(target: Text | Element | Edit): string | null {
    if (target instanceof Text) {
      return placeIn(this.known(target)) ?? (target.parentElement ? this.placeOf(target.parentElement) : null);
    }
    if (target instanceof Element) {
      const source = this.previewOf(target)?.[1].block ?? target;
      return source.closest(`[${STAMP_ATTR}]`)?.getAttribute(STAMP_ATTR) ?? null;
    }
    return placeIn(target.kind === 'text' ? target.resolution : undefined) ?? target.target.parent ?? target.target.callers[0] ?? placeIn(target.resolution);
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
      this.hooks.notify(UNREACHABLE);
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
    this.writing(() => {
      for (const [other, shown] of this.trial) {
        if (other === node) continue;
        if (other.isConnected) other.data = shown;
        this.trial.delete(other);
      }
      if (node && text !== undefined) {
        if (!this.trial.has(node)) this.trial.set(node, node.data);
        node.data = text;
      }
    });
  }

  /**
   * Reads something off the page with a text saying each of `texts` in turn. None of them is drawn: the text says what
   * it did again before the browser paints.
   */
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
    this.writing(() => {
      for (const node of nodes) {
        this.trial.set(node, node.data);
        node.data = edit.before;
      }
    });
    return true;
  }

  /** The texts on this page that show a text edit's new words, or are showing its old ones for a moment. */
  private showingNew(edit: Edit): Text[] {
    if (edit.kind !== 'text' || edit.page !== this.page) return [];
    const after = normalize(edit.after);
    return this.locate(edit).filter((node) => normalize(this.trial.get(node) ?? node.data) === after && !hiddenBlock(node));
  }

  /** Whether the words a text edit replaced can be shown in place: the page shows its new words somewhere. */
  canPeek(edit: Edit): boolean {
    return this.showingNew(edit).length > 0;
  }

  // ---- Sending and undoing ----

  /**
   * Sends what waits, on every page or only the edits named. Returns how many of them are left for an agent:
   * the rest is in the code already.
   */
  async send(only?: string[]): Promise<number> {
    if (this.active) this.commit();
    this.saveUnsaved();
    // Edits made a moment ago may still be on their way to the hub.
    while (this.tasks.size) await Promise.allSettled([...this.tasks]);
    const pending = this.state.edits.filter((edit) => edit.status === 'pending' && (!only || only.includes(edit.id)));
    if (!pending.length) return 0;
    for (const edit of pending) this.picture(edit);
    const sent = await this.change(
      pending.map((edit) => ({ ...edit, status: 'sent', updatedAt: Date.now() })),
      'Could not send.',
      () => this.api.send(pending.map((edit) => edit.id)),
    );
    return sent ? (sent.handed ?? pending.length) : 0;
  }

  /** Asks the hub for something, and tells the person when it could not be asked. */
  private async ask<T>(asked: Promise<T>, failed: string): Promise<T | undefined> {
    try {
      return await asked;
    } catch {
      this.hooks.notify(`${failed} Is the dev server still running?`);
      return undefined;
    }
  }

  /** Shows edits as the person has just made them while the hub is asked for the same. When it cannot be, they are shown as they stood. */
  private async change<T>(edits: Edit[], failed: string, ask: () => Promise<T>): Promise<T | undefined> {
    const before = edits.map(({ id }) => ({ edit: this.edit(id), unechoed: this.optimistic.get(id) }));
    const made = edits.map((edit) => this.putEdit(edit));
    const asked = ask();
    this.refresh();
    const answer = await this.ask(asked, failed);
    if (answer !== undefined) {
      for (const one of made) one.takenAt = Date.now();
      return answer;
    }
    before.forEach(({ edit, unechoed }, index) => {
      // Changed again meanwhile: the later change stands.
      if (!edit || this.optimistic.get(edit.id) !== made[index]) return;
      this.optimistic.delete(edit.id);
      if (unechoed && !unechoed.takenAt) this.optimistic.set(edit.id, unechoed);
      this.state = { ...this.state, edits: this.state.edits.map((other) => (other.id === edit.id ? edit : other)) };
    });
    this.refresh();
    return undefined;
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
    const taken: Edit[] = edit.thread?.length ? [] : [{ ...edit, status: 'pending', result: undefined, updatedAt: Date.now() }];
    await this.change(taken, 'Could not take it back.', () => this.api.recall(id));
  }

  /**
   * Answers what the agent made of a note with another request, such as "even lighter".
   * The note goes to the agent again, with everything that was said about it before.
   */
  async follow(id: string, note: string, clip?: Taken): Promise<void> {
    const edit = this.edit(id);
    const text = note.trim();
    if (!edit || !text) return;
    // What the element reads now: the agent may have given it other words, and it is found by its words.
    const block = edit.page === this.page ? this.findBlock(edit) : null;
    const shows = block ? this.noteWords(block) : undefined;
    const answered = this.answer(edit, { note: text, undo: undefined, before: shows ?? edit.before });
    await this.change([answered], 'Could not send.', async () => this.api.follow(id, text, shows, clip && (await toUpload(clip))));
  }

  /**
   * Turns down what the agent made of a note. Nothing but an agent changes the code for a note,
   * so it is an agent that is asked to put the code back as it was before the note.
   */
  async reject(id: string): Promise<void> {
    const edit = this.edit(id);
    if (!edit) return;
    await this.change([this.answer(edit, { undo: true })], 'Could not ask for it to be put back.', () => this.api.reject(id));
  }

  /** A note as answered by the person and on its way, which it is shown as until the hub says how it stands. */
  private answer(edit: Edit, next: Partial<Edit>): Edit {
    const now = Date.now();
    const thread = [...(edit.thread ?? [])];
    if (edit.undo) thread.push({ by: 'person', text: '', at: edit.updatedAt, undo: true });
    else if (edit.note) thread.push({ by: 'person', text: edit.note, at: edit.updatedAt, ...(edit.clip ? { clip: edit.clip } : {}) });
    // As the hub keeps it: Last Word answered a note it put back itself, or whose agent was stopped.
    if (edit.result) thread.push({ by: edit.direct || edit.stopped ? 'lastword' : 'agent', text: edit.result, at: now });
    this.reported.delete(edit.id);
    this.likeness.delete(edit.id);
    // A clip that comes with the answer is known once the hub has it.
    return { ...edit, ...next, thread, clip: undefined, result: undefined, confirmedBy: undefined, direct: undefined, stopped: undefined, status: 'sent', updatedAt: now };
  }

  /** Sends an edit again after it failed. */
  async retry(id: string): Promise<void> {
    const edit = this.edit(id);
    if (!edit) return;
    this.reported.delete(id);
    this.picture(edit);
    await this.change([{ ...edit, status: 'sent', result: undefined, updatedAt: Date.now() }], 'Could not send.', () => this.api.send([id]));
  }

  // ---- Before and after ----

  /**
   * Takes a picture of what a note is pinned to, as it is before an agent has the note.
   * What the agent makes of it cannot be shown beforehand, so this is what "before" will mean.
   */
  private picture(edit: Edit): void {
    if (edit.kind !== 'note' || edit.page !== this.page || aboutPage(edit)) return;
    // A note that was answered has its picture: "before" stays what was there before the first answer.
    // So does one whose version may still be in the code: what the page shows is not how it was.
    if (edit.thread?.length || edit.versions?.dirty) return;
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
      const { elements } = this.elementsFor(edit.target);
      const index = elements.indexOf(block);
      if (index >= 0) Object.assign(look, { index, of: elements.length });
    }
    this.looks.set(edit.id, { look });
    this.likeness.delete(edit.id);
    if (look) void this.api.saveLook(edit.id, look).catch(() => undefined);
  }

  /**
   * The picture taken of a note's element when the note was sent, once it is known. A page that was
   * loaded since, or another tab, asks the hub for it once, and the editor is told when it is there.
   */
  lookOf(edit: Edit): Look | null {
    if (edit.kind !== 'note' || edit.status === 'pending' || edit.page !== this.page || aboutPage(edit)) return null;
    return this.kept(edit.id);
  }

  /** A picture the hub keeps, asked for once: of version `number` of a note, taken `at` that time, or of its element before the note. */
  private kept(id: string, number = 0, at?: number): Look | null {
    const key = lookKey(id, number);
    const known = this.looks.get(key);
    if (known && known.at === at) return known.look;
    const asked = { look: null as Look | null, asking: true, at };
    this.looks.set(key, asked);
    void this.api.look(id, number).then((look) => {
      asked.asking = false;
      // One taken here in the meantime is the newer.
      if (!look || this.looks.get(key) !== asked) return;
      asked.look = look;
      this.hooks.changed();
    });
    return null;
  }

  /**
   * For a note the agent has finished: the picture taken when it was first sent, the element it is
   * pinned to, and whether that element looks different now. Null when there is no picture,
   * the element is not on the page, or it is not yet known; then the editor is told once it is.
   * A note that failed after an earlier answer has one too: the code may hold what was made before.
   */
  before(edit: Edit): Before | null {
    const pictured = this.pictureOf(edit);
    if (!pictured) return null;
    const { look, block } = pictured;
    const now = Date.now();
    let known = this.likeness.get(edit.id);
    if (!known || now - known.at > known.wait / 2) {
      let compared = { like: false, moved: false };
      const started = performance.now();
      try {
        compared = compareLook(block, look);
      } catch {
        // Not comparable: the picture is offered, and the person judges.
      }
      // Looking at a large element takes a while, and the page stands still meanwhile: it is looked at less often,
      // twenty times as long as it took to look at, and again once half of that has passed.
      known = { at: now, ...compared, wait: Math.max(LOOK_AGAIN_MS, (performance.now() - started) * 20) };
      this.likeness.set(edit.id, known);
    }
    if (!known.like) {
      // Right after the code changed, as when it was put back at once, the page may not have the change yet: until
      // it has had the time, this is looked at again, or the card would go on saying what is no longer so.
      if (now - edit.updatedAt < LOOK_GRACE_MS * 2) this.later(`look:${edit.id}`, known.wait);
      // Code that was just put back is given the same time to show as code that was just changed.
      return { look, block, state: edit.undo && now - edit.updatedAt < LOOK_GRACE_MS ? 'settling' : 'changed' };
    }
    // A page takes a change of the code without a word. Until it does, this is looked at again.
    this.later(`look:${edit.id}`, known.wait);
    return { look, block, state: now - edit.updatedAt < LOOK_GRACE_MS ? 'settling' : known.moved ? 'moved' : 'same' };
  }

  /**
   * The picture of a note's element and that element as it is now, as `before` finds them but without
   * comparing the two: comparing looks at every part of the element, which is slow on a large one, and
   * at the press of a button the picture is wanted at once.
   */
  pictureOf(edit: Edit): Pick<Before, 'look' | 'block'> | null {
    if (edit.status !== 'landed' && !(edit.status === 'failed' && edit.thread?.length)) return null;
    return this.original(edit);
  }

  /**
   * How a note's element looked when the note was sent, and the element now, whatever the note's state: the "original"
   * among its versions. Null when either is not there, or the picture is not known yet.
   */
  original(edit: Edit): Pick<Before, 'look' | 'block'> | null {
    return this.over(edit, this.lookOf(edit));
  }

  /** The picture of a version of a note, and the element to lay it over. Null until the picture is there. */
  version(edit: Edit, number: number): Pick<Before, 'look' | 'block'> | null {
    return this.over(edit, this.versionLook(edit, number));
  }

  /** A picture of a note's element, with the element to lay it over while that is on the page. */
  private over(edit: Edit, look: Look | null): Pick<Before, 'look' | 'block'> | null {
    const block = look ? this.findBlock(edit) : null;
    return look && block?.isConnected ? { look, block } : null;
  }

  /**
   * The picture of a version of a note. The hub is asked for it once, and again for the same number in a new round,
   * or after it did not come; the editor is told when it is there. Null until then, and when the page did not take one.
   */
  versionLook(edit: Edit, number: number): Look | null {
    const version = edit.versions?.list[number - 1];
    if (version?.seen !== 'shown' || edit.page !== this.page) return null;
    return this.kept(edit.id, number, version.at);
  }

  /**
   * Has the pictures of a note that did not come asked for again the next time they are looked for, or only that of
   * version `number`, 0 being the original; with no note, those of every note. Never one that is still on its way.
   */
  lookAgain(id?: string, number?: number): void {
    for (const [key, known] of this.looks) {
      const wanted = !id || (number === undefined ? key.split(':')[0] === id : key === lookKey(id, number));
      if (wanted && !known.look && !known.asking) this.looks.delete(key);
    }
  }

  /** Keeps the version the person chose: the hub leaves it in the code or puts it in, or else the agent builds it again. */
  async useVersion(id: string, number: number): Promise<void> {
    await this.ask(this.api.useVersion(id, number), 'Could not send.');
  }

  /**
   * The tab this page is in, by a name that a page loaded again in it has as well. The hub ends a trial when the tab
   * that tries a version is gone, or has gone to another page.
   */
  readonly tab = tabName();

  /** Whether this page tries a version of a note in the code now. */
  triesHere(edit: Edit): boolean {
    return !!edit.versions?.live && !edit.versions.chosen && edit.status === 'landed' && edit.versions.liveIn === this.tab;
  }

  /** Puts a version of a note in the code for this page to try; 0 takes it out. */
  async tryVersion(id: string, number: number): Promise<void> {
    // Asked once to take it out: the page draws again many times before the hub's answer comes.
    const now = Date.now();
    if (!number && now - (this.ending.get(id) ?? 0) < 2000) return;
    if (number) this.ending.delete(id);
    else this.ending.set(id, now);
    await this.ask(this.api.tryVersion(id, number, this.tab, this.page), number ? 'Could not put it in the code.' : 'Could not take it out of the code.');
  }

  /** When this page last asked for the version of each note to come out of the code. */
  private ending = new Map<string, number>();

  /** Takes out of the code every version this page tries. */
  endTrials(): void {
    for (const edit of this.state.edits) if (this.triesHere(edit)) void this.tryVersion(edit.id, 0);
  }

  /** Keeps the original of a note's versions: one in the code comes out, and the note goes. */
  async keepOriginal(id: string): Promise<void> {
    await this.ask(this.api.keepOriginal(id), 'Could not keep the original.');
  }

  /** Stops the making of a note's versions. What the agent built is put back, and what was pictured is kept. */
  async stopVersions(id: string): Promise<void> {
    await this.ask(this.api.recall(id), 'Could not stop it.');
  }

  /** Asks the agent to put back what an edit replaced. */
  async revert(id: string): Promise<void> {
    await this.ask(this.api.revert(id, randomId()), 'Could not revert.');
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
    for (const element of this.elementsFor(request.target).elements) {
      for (const node of directTextNodes(element)) if (normalize(this.truthOf(node)) === words) return node;
    }
    return null;
  }

  stopAgent(): void {
    void this.ask(this.api.stopAgent(), 'Could not stop the agent.');
  }

  /** Picks the model the dev server's Claude Code is asked for, how hard it thinks, or both. */
  setAgent(choice: { model?: string; effort?: string }): void {
    void this.ask(this.api.setAgent(choice), 'Could not change that.');
  }

  // ---- Keeping the page in step ----

  /** Saves an edit with the hub, and does `then` once it is saved. A send waits for both. One that could not be saved is kept, to save again. */
  private save(edit: Edit, then?: () => Promise<unknown>): void {
    const local = this.optimistic.get(edit.id);
    const saving = async (): Promise<void> => {
      if (!(await this.ask(this.api.saveEdit(edit), 'Could not save the edit.'))) {
        if (local) local.saveAgain = () => this.save(edit, then);
        return;
      }
      if (local) local.takenAt = Date.now();
      if (then) await this.ask(then(), 'Could not keep the clip.');
    };
    this.track(saving());
  }

  private saveUnsaved(): void {
    for (const local of [...this.optimistic.values()]) {
      const { saveAgain } = local;
      local.saveAgain = undefined;
      saveAgain?.();
    }
  }

  /** Remembers work that has to reach the hub before a send makes sense. */
  private track(task: Promise<unknown>): void {
    this.tasks.add(task);
    void task.finally(() => this.tasks.delete(task));
  }

  private putEdit(edit: Edit): Unechoed {
    const local: Unechoed = { edit };
    this.optimistic.set(edit.id, local);
    this.discardedAt.delete(edit.id);
    this.state = { ...this.state, edits: [...this.state.edits.filter((other) => other.id !== edit.id), edit] };
    return local;
  }

  private dropEdit(id: string): void {
    this.looks.delete(id);
    this.likeness.delete(id);
    this.widenedAt.delete(id);
    this.unprovenSince.delete(id);
    this.optimistic.delete(id);
    this.discardedAt.set(id, Date.now());
    this.state = { ...this.state, edits: this.state.edits.filter((edit) => edit.id !== id) };
  }

  /** Whether some text still shows an edit because the editor wrote it there, not the framework. */
  private showsByHand(id: string): boolean {
    for (const override of this.overrides.values()) if (override.editId === id) return true;
    return false;
  }

  /** Stops showing an edit. With `restore`, texts go back to what the framework rendered. */
  private release(id: string, restore: boolean): void {
    this.writing(() => {
      for (const [node, override] of this.overrides) {
        if (override.editId !== id) continue;
        // A text that shows something for a moment goes back to the framework's words once that moment is over.
        if (restore && this.trial.has(node)) this.trial.set(node, override.truth);
        else if (restore && node.isConnected) node.data = override.truth;
        this.overrides.delete(node);
      }
      const preview = this.previews.get(id);
      if (preview) {
        this.previews.delete(id);
        // Another edit of the same block may still stand in for it.
        const stillCovered = [...this.previews.values()].some((other) => other.block === preview.block);
        if (stillCovered) preview.clone.remove();
        else standDown(preview.block, preview.clone);
      }
      this.mirrors.delete(id);
      this.reported.delete(id);
    });
  }

  /**
   * Whether the editor may change an element of the page yet, or put a mark of its own on it. On a
   * server-rendered page React has to hydrate it first: markup that changed under React before that makes
   * it throw the page away and build it again. An element React has claimed carries its fiber. One that
   * never gets a fiber, such as markup React did not render, is free once the page has settled.
   */
  settledFor(element: Element | null): boolean {
    if (!element) return false;
    if (hasFiber(element)) return true;
    const free = this.patient || (this.settled && !(element.closest(`[${STAMP_ATTR}]`) && this.reactRuns()));
    // Looked at again soon: it may have been hydrated meanwhile.
    if (!free) this.later('ready', 150);
    return free;
  }

  /** Whether React renders this page: some element written in JSX carries a fiber. A page without one is told by a sample. */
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
    const before = normalize(edit.before);
    return this.writing(() => {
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
        } else if (normalize(node.data) === before && this.settledFor(node.parentElement)) {
          this.overrides.set(node, { editId: edit.id, truth: node.data });
          node.data = edit.after;
          count++;
        }
      }
      return count;
    });
  }

  /**
   * Writes to the page. What the framework changed before is handled first, so that it is told apart
   * from what the editor writes; what the editor wrote is then forgotten, so that it is not taken for
   * a change the framework made.
   */
  private writing<T>(write: () => T): T {
    const records = this.observer.takeRecords();
    if (records.length) this.observed(records);
    const result = write();
    this.observer.takeRecords();
    return result;
  }

  private observed(records: MutationRecord[]): void {
    let foreign = false;
    for (const record of records) {
      // Once the page is known to have changed, only a change of a text can tell more.
      if (foreign && record.type !== 'characterData') continue;
      if (!pagesOwn(record)) continue;
      foreign = true;
      if (record.type !== 'characterData') continue;
      const node = record.target as Text;
      this.trial.delete(node);
      const override = this.overrides.get(node);
      if (!override) continue;
      // The framework wrote to a text the editor had changed: the page now shows what the code says.
      this.overrides.delete(node);
      this.report(override.editId, node.data);
    }
    if (foreign) this.later('observed', BURST_MS);
  }

  /** Runs `refresh` once after a delay, however often it is asked for under the same key. */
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
  private reconcile(): void {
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
    // Known to be on the server, it waits for the page to be loaded again.
    if (!unproven(edit) || this.behind.has(edit.id)) return false;
    const since = this.unprovenSince.get(edit.id) ?? Date.now();
    const waited = Date.now() - since;
    if (waited < FETCH_AFTER_MS) {
      this.later(`fetch:${edit.id}`, FETCH_AFTER_MS - waited + 50);
      return false;
    }
    // Not every page changes by itself: some read their content when the page is asked
    // for. So before this page is believed, look at what the server sends now.
    const recent = Date.now() - this.fetchedAt < FETCH_EVERY_MS;
    if (waited < APPLIED_GRACE_MS) {
      if (!recent) this.fetchFresh();
      this.later(`applied:${edit.id}`, APPLIED_GRACE_MS - waited + 50);
      return false;
    }
    if (this.fetching) return false;
    if (!recent) {
      this.fetchFresh();
      return false;
    }
    return true;
  }

  /** Asks the server for this page again and notes which applied edits it already holds. */
  private fetchFresh(): void {
    if (this.fetching) return;
    this.fetching = true;
    const done = (): void => {
      this.fetching = false;
      this.fetchedAt = Date.now();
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
    if (waiting.length && !this.hooks.mayReload()) {
      this.later('reload', RELOAD_AGAIN_MS);
      return false;
    }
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
    if (gaveUp(edit)) {
      this.release(edit.id, true);
      return;
    }
    if (SHOWN.has(edit.status) || unproven(edit)) {
      const shown = this.applyText(edit);
      void this.widen(edit);
      if (edit.status === 'pending' || edit.status === 'sent') return;
      // An agent has it, or the code is said to hold it. A text that reads the new way by itself is the proof.
      const after = normalize(edit.after);
      const nodes = this.locate(edit);
      for (const node of nodes) {
        if (!this.overrides.has(node) && normalize(node.data) === after) this.report(edit.id, node.data);
      }
      // Neither wording is on the page, but the element the text was retyped in is: it reads some other way.
      const other = nodes.length ? null : this.elementOf(edit);
      if ((shown > 0 || (other && this.settledFor(other))) && this.overdue(edit)) {
        // The code is said to hold it, but the framework never rendered the new text.
        this.release(edit.id, true);
        this.report(edit.id, other ? normalize(this.truthText(other)) : edit.before);
      }
      return;
    }
    // Landed. Texts the framework has not rewritten are still showing the edit by hand.
    if (edit.confirmedBy !== 'page' || !this.showsByHand(edit.id)) return;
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
    // What the block shows matters only once the code is said to change: before that it shows the copy.
    // Reading its markup is the costly part of this pass, so a block edit that waits to be sent skips it.
    const held = inHand(edit);
    const text = held ? normalize(this.truthText(block)) : '';
    const changed = held && withoutStamps(this.truthHtml(block)) !== withoutStamps(edit.beforeHtml ?? '');
    if (held && changed && text === normalize(edit.after)) {
      this.release(edit.id, false);
      this.report(edit.id, text);
      return;
    }
    if (!preview || !preview.clone.isConnected || preview.block !== block) {
      if (preview) this.release(edit.id, false);
      if (!this.settledFor(block)) return;
      const clone = copyOf(block);
      fillPreview(clone, edit.afterHtml ?? '');
      standIn(block, clone);
      this.previews.set(edit.id, { block, clone });
    }
    // Only an edit the code is said to hold is ever overdue, and an agent has that one in hand.
    if (this.overdue(edit)) {
      this.release(edit.id, false);
      // The same words do not mean the edit is there: it may have changed only the formatting.
      this.report(edit.id, text, !changed);
    }
  }

}

/**
 * The name of this tab. It is in the tab's storage only from one page to the next: a tab that is duplicated, or
 * opened by the page, starts with a copy of that storage, and is not to take itself for this one.
 */
function tabName(): string {
  const take = (): string | null => {
    const name = sessionStorage.getItem(TAB_KEY);
    sessionStorage.removeItem(TAB_KEY);
    return name;
  };
  try {
    const name = take() ?? randomId();
    window.addEventListener('pagehide', () => sessionStorage.setItem(TAB_KEY, name));
    // Back from the browser's cache of pages it left, the page is alive again.
    window.addEventListener('pageshow', (event) => event.persisted && take());
    return name;
  } catch {
    // Storage is blocked: a page loaded again is a tab of its own.
    return randomId();
  }
}

/** The name a picture of a note is kept under here: the note's own, and for one of its versions the number as well. */
const lookKey = (id: string, number: number): string => (number ? `${id}:${number}` : id);

/** The edits this tab has already reloaded the page for. */
function reloadedFor(): Set<string> {
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem(RELOADED_KEY) ?? '[]');
    return new Set(Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

/** Where in source a resolved text was written, as `file:line:column`; the likeliest place when it is not certain. */
function placeIn(resolution: Resolution | undefined): string | null {
  const at =
    resolution?.kind === 'literal' || resolution?.kind === 'mixed'
      ? resolution.source
      : resolution?.kind === 'ambiguous'
        ? resolution.candidates[0]
        : undefined;
  return at ? `${at.file}:${at.line}:${at.column}` : null;
}

/** Every element a selector finds, or none when the selector is not one: a tag name read from the page may be unusual. */
function queryAll(root: ParentNode, selector: string): HTMLElement[] {
  try {
    return [...root.querySelectorAll<HTMLElement>(selector)];
  } catch {
    return [];
  }
}

/** Puts a copy in a block's place: right after it, with the block hidden. */
function standIn(block: HTMLElement, clone: HTMLElement): void {
  block.after(clone);
  block.setAttribute(HIDDEN_ATTR, '');
}

/** Takes a copy away and shows its block again. */
function standDown(block: HTMLElement, clone: HTMLElement): void {
  clone.remove();
  block.removeAttribute(HIDDEN_ATTR);
}

/** The place in the code that the element around a text carries. */
const stampOver = (node: Text): string | null => node.parentElement?.getAttribute(STAMP_ATTR) ?? null;

/** Whether a text sits in a block that a copy stands in for, so that it is not seen. */
function hiddenBlock(node: Text): boolean {
  return !!node.parentElement?.closest(`[${HIDDEN_ATTR}]`);
}

/** The words an edit's block shows: before the edit and after it. */
function wordsFor(edit: Edit): string[] {
  return [normalize(edit.before), normalize(edit.after)].filter(Boolean);
}

/** Puts an edit's saved markup into a copy, without the marks around data that are there for an agent to read. */
function fillPreview(clone: HTMLElement, html: string): void {
  const template = document.createElement('template');
  template.innerHTML = html;
  const source = template.content.firstElementChild;
  if (!source) return;
  for (const data of [...source.querySelectorAll(DATA_TAG)]) data.replaceWith(...data.childNodes);
  clone.replaceChildren(...source.childNodes);
}
