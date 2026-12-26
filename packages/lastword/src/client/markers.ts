import { type Edit, type HubState, type VariationRequest, inRound } from '../shared/protocol.js';
import { apart, whole } from './bounds.js';
import { glyph, h, solid } from './build.js';
import { blockFor, rectOf } from './dom.js';
import { Drawn } from './drawn.js';
import type { Editor } from './editor.js';
import { MARKER_SIZE, type Spot, around, covered, markerSpots } from './marker-spot.js';
import type { Pin } from './pins.js';
import type { Part } from './stage.js';
import { statusLine, toDecide, versionInCode } from './status.js';

/** How long a change that has landed says so on the page before its marker goes, or is only a dot. */
const LANDED_MARK_MS = 2600;
/** How many markers there can be for what covers them to be looked at in the middle of a scroll too. */
const FEW = 30;

/** Other wordings that wait to be picked from, with the text they are for. */
export interface Wording {
  request: VariationRequest;
  node: Text;
}

/** What one marker is for: everything changed, noted or asked for on one element, and the nodes that show it. */
interface Marked {
  nodes: Set<HTMLElement | Text>;
  edits: Set<Edit>;
  wordings: Wording[];
  /** Whether all of it landed a while ago: a text that was edited then keeps a dot, to tell which were. */
  quiet: boolean;
}

/** The markers on the page, one on each element that has something unfinished. */
export class Markers implements Part {
  private readonly markers = new Map<Element, Marker>();
  /** Edits this page has seen before they landed, and when it first saw each one landed. */
  private readonly unfinished = new Set<string>();
  private readonly landedAt = new Map<string, number>();
  private fadeTimer = 0;

  constructor(private readonly editor: Editor) {}

  /** The marker that an edit is under. */
  of(id: string): Marker | undefined {
    return [...this.markers.values()].find((marker) => marker.ids.includes(id));
  }

  /** Other wordings that wait for a text in an element. */
  wordingOn(element: Element): Wording | undefined {
    return this.markers.get(element)?.wordings[0];
  }

  update(): void {
    const { open, popover } = this.editor;
    const marked = open ? this.collect() : new Map<Element, Marked>();
    for (const [element, marker] of this.markers) {
      if (marked.has(element)) continue;
      marker.remove();
      this.markers.delete(element);
      // The page put another element in place of this one, as a version in the code may. A card that is the way
      // back from that version stays until the element is there again.
      if (popover.shows(element) && !popover.card?.stays?.()) popover.close('replaced');
    }
    for (const [element, what] of marked) {
      const marker = this.markers.get(element) ?? new Marker(this.editor, element);
      this.markers.set(element, marker);
      marker.draw(what);
    }
  }

  /** What is to be marked on this page, by the element it is on. */
  private collect(): Map<Element, Marked> {
    const { elementCards, popover, session } = this.editor;
    const marked = new Map<Element, Marked>();
    const add = (element: Element, node: HTMLElement | Text, quiet = false): Marked => {
      const what = marked.get(element) ?? { nodes: new Set(), edits: new Set(), wordings: [], quiet: true };
      marked.set(element, what);
      what.nodes.add(node);
      what.quiet &&= quiet;
      return what;
    };
    const now = Date.now();
    let next = Infinity;
    for (const edit of session.pageEdits()) {
      if (edit.id === session.typing.active?.editId) continue;
      const until = this.markedUntil(edit);
      if (until > now) next = Math.min(next, until);
      const quiet = until <= now && stillChanged(edit, session.state.edits);
      const wanted = until > now || quiet || elementCards.revealed.has(edit.id);
      for (const node of session.finder.anchors(edit)) {
        const element = elementOf(node);
        if (element && (wanted || popover.shows(element))) add(element, node, quiet).edits.add(edit);
      }
    }
    for (const request of session.state.variations) {
      const node = session.finder.textFor(request);
      const element = node && elementOf(node);
      // While its card is open, or the text is retyped with a card beside it, that is what shows it.
      if (!element || popover.card?.request?.() === request.id || session.typing.active?.block.contains(node)) continue;
      add(element, node).wordings.push({ request, node });
    }
    window.clearTimeout(this.fadeTimer);
    if (next < Infinity) this.fadeTimer = window.setTimeout(() => this.editor.stage.render(), next - now + 40);
    return marked;
  }

  /** Until when an edit is marked as more than changed: for as long as it is unfinished, and a moment after it has landed. */
  private markedUntil(edit: Edit): number {
    if (edit.status !== 'landed') {
      this.unfinished.add(edit.id);
      this.landedAt.delete(edit.id);
      return Infinity;
    }
    // One that had landed before this page was opened has nothing new to say.
    if (!this.landedAt.has(edit.id)) this.landedAt.set(edit.id, this.unfinished.has(edit.id) ? Date.now() : 0);
    return toDecide(edit) ? Infinity : this.landedAt.get(edit.id)! + LANDED_MARK_MS;
  }

  place(): void {
    // A marker would show through a header its element has scrolled under. Looking for one takes a while.
    const looks = this.editor.stage.pins.settled || this.markers.size <= FEW;
    const taken: DOMRect[] = [];
    for (const marker of this.markers.values()) {
      const box = marker.place(looks, taken);
      if (box) taken.push(box);
    }
  }
}

/** One marker, and the button on it that opens what it is for. */
class Marker {
  ids: string[] = [];
  wordings: Wording[] = [];
  private nodes: (HTMLElement | Text)[] = [];
  private readonly button = h('button', { class: 'marker', type: 'button', onclick: () => this.press() });
  private readonly pin: Pin;
  private readonly drawn = new Drawn();
  /** Which of its places it has. */
  private at: Spot['at'] | null = null;
  /** How wide the button is, 0 until it is measured: once it is shown, and again whenever what it holds changes. */
  private width = 0;

  constructor(
    private readonly editor: Editor,
    readonly element: Element,
  ) {
    this.pin = editor.stage.pins.create(4, { clipped: true });
    this.pin.root.append(this.button);
  }

  remove(): void {
    this.editor.stage.pins.remove(this.pin);
  }

  private press(): void {
    const { elementCards, popover, stage, wordings } = this.editor;
    const [wording] = this.wordings;
    if (popover.shows(this.element)) popover.close();
    else if (!this.ids.length && wording) wordings.open(wording.node, wording.request);
    else elementCards.open(this.ids, this.element, () => this.rect());
    stage.render();
  }

  draw(marked: Marked): void {
    const { popover, session } = this.editor;
    const edits = [...marked.edits];
    this.nodes = [...marked.nodes];
    this.ids = edits.map((edit) => edit.id);
    this.wordings = marked.wordings;
    const asked = marked.wordings.map((wording) => wording.request.status);
    const tone = edits.length ? toneOf(edits) : askedTone(asked);
    const notes = edits.filter((edit) => edit.kind === 'note').length;
    const texts = edits.length - notes;
    const open = popover.shows(this.element);
    const inCode = edits.some(versionInCode);
    const label = labelOf(edits, asked, session.state.agent);
    if (!this.drawn.changed('button', tone, texts, notes, asked, open, inCode, marked.quiet, label)) return;
    this.width = 0;
    this.button.className = `marker${open ? ' open' : ''}${marked.quiet ? ' quiet' : ''}`;
    this.button.dataset.tone = tone;
    this.button.title = label;
    this.button.setAttribute('aria-label', label);
    const state = tone === 'working' ? h('span', { class: 'spinner' }) : tone === 'landed' ? glyph('check') : tone === 'failed' && glyph('alert');
    const parts = [state, texts > 0 && glyph('pencil'), notes > 0 && glyph('note'), asked.length > 0 && glyph('layers'), inCode && h('span', { class: 'in-code' })];
    this.button.replaceChildren(...(marked.quiet ? [] : solid(parts)));
  }

  /** Puts it where it hides no words, clear of the markers that have taken their places. Returns its box. */
  place(looks: boolean, taken: DOMRect[]): DOMRect | null {
    const { pins } = this.editor.stage;
    let box = this.choose(taken);
    this.pin.show(!!box);
    if (!box) return null;
    if (!this.width) {
      // Measured once it is shown, and placed again for the width it has.
      this.width = this.button.offsetWidth;
      if (this.width) box = this.choose(taken) ?? box;
    }
    pins.place(this.pin, this.element.isConnected ? this.element : null, box.left, box.top);
    const { shift } = this.pin;
    box = new DOMRect(box.left + shift.x, box.top + shift.y, box.width, box.height);
    if (looks) this.button.toggleAttribute('data-covered', covered(this.element, box.left + box.width / 2, box.top + MARKER_SIZE / 2));
    return box;
  }

  /** The first of its places that is whole in the window and free. In the middle of a scroll it keeps the one it has. */
  private choose(taken: DOMRect[]): DOMRect | null {
    const wide = this.width || MARKER_SIZE;
    const spots = markerSpots(this.element, this.nodes, wide);
    const boxOf = (spot: Spot): DOMRect => new DOMRect(spot.left, spot.top, wide, MARKER_SIZE);
    const seen = spots.filter((spot) => whole(boxOf(spot)));
    const kept = !this.editor.stage.pins.settled && spots.find((spot) => spot.at === this.at);
    const spot = kept || (seen.find((one) => taken.every((box) => apart(box, boxOf(one)))) ?? seen[0] ?? spots[0]);
    if (!spot) return null;
    this.at = spot.at;
    return boxOf(spot);
  }

  /** The part of the screen that what is marked takes up, with the marker itself: what the card it opens keeps clear of. */
  rect(): DOMRect | null {
    const marked = this.nodes.flatMap((node) => rectOf(node) ?? []).filter((rect) => rect.width || rect.height);
    const own = this.pin.shown ? this.button.getBoundingClientRect() : null;
    return marked.length ? around(own?.width ? [...marked, own] : marked) : null;
  }
}

/** The element that carries the marker of a node: a text is marked on the block it is in. */
const elementOf = (node: HTMLElement | Text): HTMLElement | null => (node instanceof Text ? (blockFor(node) ?? node.parentElement) : node);

/** Whether the page still reads the way an edit made it: it put nothing back, and nothing put it back since. */
const stillChanged = (edit: Edit, all: Edit[]): boolean =>
  edit.kind !== 'note' && !edit.reverts && !all.some((other) => other.reverts === edit.id && other.status === 'landed');

/** The state that says most about a group of edits: what went wrong first, then what is on its way. */
function toneOf(edits: Edit[]): Edit['status'] {
  const has = (...statuses: Edit['status'][]): boolean => edits.some((edit) => statuses.includes(edit.status));
  if (has('failed', 'mismatch')) return 'failed';
  if (has('working', 'applied')) return 'working';
  if (has('sent')) return 'sent';
  return has('pending') ? 'pending' : 'landed';
}

/** The same for other wordings of a text. Those that are there wait for the person, like a change that was not sent yet. */
const askedTone = (asked: VariationRequest['status'][]): Edit['status'] => (asked.includes('failed') ? 'failed' : asked.includes('done') ? 'pending' : 'working');

const several = (count: number, one: string, more: string): string => (count === 1 ? one : count ? `${count} ${more}` : '');

/** What a marker says in words. How it stands is said when it is for one thing only. */
function labelOf(edits: Edit[], asked: VariationRequest['status'][], agent: HubState['agent']): string {
  const notes = edits.filter((edit) => edit.kind === 'note').length;
  const what = [several(edits.length - notes, 'a text change', 'text changes'), several(notes, 'a note', 'notes'), asked.length ? 'versions of a text' : ''].filter(Boolean).join(' and ');
  const [edit] = edits;
  let state = '';
  if (!edit) {
    const tone = askedTone(asked);
    state = tone === 'pending' ? 'Pick one, or keep the original' : tone === 'failed' ? 'Could not be written' : 'Being written';
  } else if (edits.length === 1 && !asked.length) {
    const decide = !toDecide(edit) ? '' : inRound(edit) ? '. Open it to compare them' : '. Open it to go on, resolve or reject';
    state = statusLine(edit, agent) + decide;
  }
  return `${what[0].toUpperCase()}${what.slice(1)}. ${state}`.trim();
}
