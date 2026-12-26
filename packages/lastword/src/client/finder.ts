import { type Edit, type EditTarget, type VariationRequest, aboutPage } from '../shared/protocol.js';
import { CLONE_ATTR, HIDDEN_ATTR, directTextNodes, normalize } from './dom.js';
import { headingOver } from './heading.js';
import { isCovered } from './overlay.js';
import type { Session } from './session.js';
import { elementsWithStamp, kindIn, renderedBy, stampsOf, unstamped } from './stamps.js';
import { inHand } from './status.js';

/** How much of an element's words a note keeps, to find the element again by them. */
export const NOTE_WORDS = 400;
/** How many elements of a kind from one file a note counts its element among, and how much of each one's words it keeps. */
const MOST_AMONG = 30;
const AMONG_WORDS = 60;

/** The elements that an edit may be for. */
interface Candidates {
  elements: HTMLElement[];
  /** Every place in the code that the edit was made with still matches. */
  exact?: boolean;
  /** The element's own place matches no more: these are all of its kind from its file. */
  loose?: boolean;
}

/** Finds what an edit was made on again, by the places in the code and the words it was made with. */
export class Finder {
  /** The element each note with versions was last found on. A version may give it other words and move it in the code. */
  private readonly noteBlocks = new Map<string, HTMLElement>();
  /** The texts each edit applies to, as they were last looked up. */
  private located = new WeakMap<Edit, Text[]>();

  constructor(private readonly session: Session) {}

  targetOf(element: Element): EditTarget {
    return { ...stampsOf(element), tag: element.localName, context: headingOver(element, (heading) => this.session.overlay.wordsOf(heading)) };
  }

  /** Where a note's element stands among the elements of its kind from its file, when they are few enough. */
  amongOf(element: HTMLElement): EditTarget['among'] {
    const { parent } = stampsOf(element);
    if (!parent) return undefined;
    const kind = kindIn(parent, element.localName);
    const at = kind.indexOf(element);
    if (at < 0 || kind.length > MOST_AMONG) return undefined;
    return { at, of: kind.length, words: kind.map((one) => this.wordsIn(one, AMONG_WORDS)) };
  }

  /** The first words of an element as the framework rendered it, which it is known again by. */
  wordsIn(element: Element, most = NOTE_WORDS): string {
    return normalize(this.session.overlay.wordsOf(element)).slice(0, most);
  }

  candidates({ parent, callers, tag, gone }: EditTarget): Candidates {
    if (gone) return { elements: [] };
    if (!parent) return { elements: unstamped(tag, callers), loose: true };
    const stamped = elementsWithStamp(parent);
    const exact = stamped.filter((element) => renderedBy(element, [parent, ...callers]));
    if (exact.length) return { elements: exact, exact: true };
    // Lines that moved may have put another element at the place: one of another kind is not it.
    const same = stamped.filter((element) => element.localName === tag);
    return same.length ? { elements: same } : { elements: kindIn(parent, tag), loose: true };
  }

  /** The one element a text was retyped in, when its places in the code still find exactly that one. */
  elementOf(edit: Edit): HTMLElement | null {
    const { elements, loose } = this.candidates(edit.target);
    return !loose && elements.length === 1 ? elements[0] : null;
  }

  /** The page is not what it was: what was found on it is looked up again. */
  lookAgain(): void {
    this.located = new WeakMap();
  }

  /** The framework's text nodes an edit applies to: every place on the page fed by the same source. */
  locate(edit: Edit): Text[] {
    let nodes = this.located.get(edit);
    if (!nodes) this.located.set(edit, (nodes = this.textsFor(edit)));
    return nodes;
  }

  private textsFor(edit: Edit): Text[] {
    const { code, mirrors, overlay } = this.session;
    const words = [normalize(edit.before), normalize(edit.after)];
    const fits = (node: Text): boolean => {
      const shows = overlay.editOn(node);
      return shows ? shows === edit.id : words.includes(normalize(node.data));
    };
    const mirrored = mirrors.of(edit.id).filter((node) => node.isConnected && fits(node));
    const shown = [...overlay.textsOf(edit.id), ...mirrored];
    // The hub moves the places of an edit with the code. A page that has yet to take that code may have another element there.
    if (code.behind) return [...new Set(shown)];
    const { elements, exact } = this.candidates(edit.target);
    const stamped = elements.flatMap(directTextNodes).filter(fits);
    // Found at its own place, it is nowhere else but where the same words of the code are shown.
    return [...new Set([...(exact && stamped.length ? mirrored : shown), ...stamped])];
  }

  /** How many places on this page an edit changes. */
  places(edit: Edit): number {
    if (edit.kind !== 'text' || edit.page !== this.session.page) return 1;
    return Math.max(1, this.locate(edit).length);
  }

  /** What the marker of an edit sits on. */
  anchors(edit: Edit): (HTMLElement | Text)[] {
    if (edit.page !== this.session.page || aboutPage(edit)) return [];
    const { previews } = this.session.overlay;
    const preview = previews.get(edit.id);
    if (preview?.clone.isConnected) return [preview.clone];
    if (edit.kind === 'text') {
      const nodes = this.locate(edit);
      if (nodes.length) return nodes.filter((node) => !isCovered(node));
      // Neither wording is on the page, as when the code under the text was changed by hand: its element carries the marker.
      const element = this.elementOf(edit);
      return element && !element.closest(`[${HIDDEN_ATTR}]`) ? [element] : [];
    }
    const block = this.blockOf(edit);
    if (!block) return [];
    // A block the person retyped is shown by its copy, and so is what is pinned to it.
    const covering = block.hasAttribute(HIDDEN_ATTR) && [...previews.values()].find((other) => other.block === block && other.clone.isConnected);
    return [covering ? covering.clone : block];
  }

  /**
   * The framework's block that a block edit or a note is for. A version of a note may take away the words and the place it
   * is found by, but React keeps the element across such a change: the one it was last found on stands in.
   */
  blockOf(edit: Edit): HTMLElement | null {
    const found = this.lookUp(edit);
    if (!edit.versions) return found;
    if (found) this.noteBlocks.set(edit.id, found);
    const kept = this.noteBlocks.get(edit.id);
    return found ?? (kept?.isConnected ? kept : null);
  }

  private lookUp(edit: Edit): HTMLElement | null {
    const { elements, loose, exact } = this.candidates(edit.target);
    if (!elements.length) return null;
    const words = wordsFor(edit);
    const matching = elements.filter((element) => words.includes(this.wordsIn(element, edit.kind === 'note' ? NOTE_WORDS : Infinity)));
    if (exact || !edit.target.among) {
      if (matching.length) return matching[0];
      if (!loose && elements.length === 1) return elements[0];
      // An agent may have given it other words: it is the one in its place, of its kind in the file or in the cards of one list.
      const placed = this.placed(edit.target);
      if (placed) return placed;
      const was = this.session.looks.of(edit);
      return was?.of === elements.length && was.index !== undefined ? (elements[was.index] ?? null) : null;
    }
    // Lines moved, and another element may be at its own place now: only its words, or its place among its kind, tell.
    if (matching.length === 1) return matching[0];
    const placed = this.placed(edit.target);
    return placed && (!matching.length || matching.includes(placed)) ? placed : (matching[0] ?? null);
  }

  /** The element in a note's place among its kind, when there are as many as there were and every other one reads as it did. */
  private placed({ among, parent, tag }: EditTarget): HTMLElement | null {
    if (!among || !parent) return null;
    const kind = kindIn(parent, tag);
    const element = kind.length === among.of ? kind[among.at] : undefined;
    if (!element) return null;
    // One that holds it, or that it holds, shares its words.
    const same = (other: HTMLElement, index: number): boolean => other.contains(element) || element.contains(other) || this.wordsIn(other, AMONG_WORDS) === among.words[index];
    return kind.every(same) ? element : null;
  }

  /**
   * Where a block edit's block is now. While the agent's change comes in, the framework may give the element to its
   * neighbour's words: a list that loses one item and gains another keeps every element it had.
   */
  follow(edit: Edit, block: HTMLElement): HTMLElement {
    const words = wordsFor(edit);
    const reads = (element: HTMLElement): boolean => words.includes(this.wordsIn(element, Infinity));
    if (!inHand(edit) || reads(block)) return block;
    const isNeighbour = (other: Element): other is HTMLElement => other instanceof HTMLElement && other.localName === block.localName && !other.hasAttribute(CLONE_ATTR);
    return [...(block.parentElement?.children ?? [])].filter(isNeighbour).find(reads) ?? block;
  }

  /** The text other wordings were asked for, when this page still shows it. */
  textFor(request: VariationRequest): Text | null {
    if (request.page !== this.session.page) return null;
    const words = normalize(request.text);
    const texts = this.candidates(request.target).elements.flatMap(directTextNodes);
    return texts.find((node) => normalize(this.session.overlay.truthOf(node)) === words) ?? null;
  }

  /** How many other texts on the page are fed by the same place in source as this one, as far as the page can tell. */
  shared(node: Text): number {
    const { parentElement } = node;
    const { parent, callers } = parentElement ? stampsOf(parentElement) : {};
    if (!parent) return 0;
    const words = (text: Text): string => normalize(this.session.overlay.truthOf(text));
    const twins = elementsWithStamp(parent).filter((element) => renderedBy(element, [parent, ...(callers ?? [])]));
    return twins.flatMap(directTextNodes).filter((other) => other !== node && words(other) === words(node)).length;
  }

  /** Lets go of the elements kept for notes whose versions are gone. */
  forget(): void {
    for (const [id, block] of this.noteBlocks) {
      if (!block.isConnected || !this.session.edits.get(id)?.versions) this.noteBlocks.delete(id);
    }
  }
}

/** The words an edit's block shows: before the edit and after it. */
const wordsFor = (edit: Edit): string[] => [normalize(edit.before), normalize(edit.after)].filter(Boolean);
