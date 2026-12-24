import { type AgentActivity, CLIP_SECONDS, type ClientConfig, type Clip, type Edit, type HubState, type VariationRequest, aboutPage, inRound } from '../shared/protocol.js';
import { agentWhy, plainBack, tryWhy } from '../shared/why.js';
import { HubClient } from './api.js';
import { ALT, type Child, MOD, button, counter, glyph, grow, h, isMac, keepCaret, line, onEnter, sendButton, solid, tool } from './build.js';
import { type ClipHost, ClipRecorder, ClipSlot } from './clip.js';
import { DockPlace } from './dock-place.js';
import {
  CLONE_ATTR,
  DARK_ATTR,
  HOST_TAG,
  MODE_ATTR,
  STAMP_ATTR,
  STYLE_ATTR,
  blockFor,
  cloneOf,
  directTextNodes,
  inUi,
  normalize,
  placeCaret,
  randomId,
  rectOf,
  textAt,
  textNodesIn,
} from './dom.js';
import { HOVER_EVENTS, cancelsDefault } from './events.js';
import { type Piece, wordDiff } from './diff.js';
import { Peek } from './peek.js';
import { modelPicker } from './picker.js';
import { type Pin, Pins } from './pins.js';
import { type Mode, Rail } from './rail.js';
import { wrapsTo } from './ring.js';
import { Session, UNREACHABLE, inHand } from './session.js';
import { Spots, apart } from './spots.js';
import { ClipPictures } from './pictures.js';
import { keptStrip } from './strip.js';
import { css, pageCss } from './styles.js';
import { EXPLAIN_ATTR, Tips } from './tip.js';
import { watchTone } from './tone.js';
import { beforeComposing, cutFrom, keepUnseen, oneLine, selectAllOf, typeInto } from './unseen.js';
import { Flip, askVersions, pictured, tryable, versionsLine, versionsPart } from './versions.js';

declare global {
  interface Window {
    __lastWord?: ClientConfig;
    __lastWordLoaded?: boolean;
  }
}

/**
 * Keeps a choice in this browser, across reloads, or with `tab` for as long as the tab is open.
 * Storage can be blocked: the choice is then not remembered, and nothing else is lost.
 */
function remember(key: string, value: string, tab = false): void {
  try {
    (tab ? sessionStorage : localStorage).setItem(key, value);
  } catch {
    // Not remembered across reloads.
  }
}

/** What a modal from a UI library puts on everything outside it, to hide it or make it inert. */
const SHUT_OUT = ['aria-hidden', 'data-aria-hidden', 'inert'];

/** A note whose versions are being made or compared on its card. */
const comparing = (edit: Edit): boolean => inRound(edit) && edit.status !== 'pending';

/** Whether the code holds a version of a note that the person has not chosen: one tried, or one left in. */
const versionInCode = (edit: Edit): boolean => !!edit.versions?.live && !edit.versions.chosen;

/** Where a tab keeps the note whose card was open on the version it tries (`Editor.trialCard`). */
const TRIAL_CARD = 'lastword:trial-card';

/**
 * Why the versions of a note can be looked at and not tried, said once on the card: the dev server keeps none of
 * them whole. Null when one of them can be tried, or none has a picture.
 */
function triesWhy(edit: Edit & { versions: NonNullable<Edit['versions']> }): string | null {
  const shown = edit.versions.list.filter((version) => version.seen === 'shown');
  if (!shown.length || shown.some((version) => version.kept)) return null;
  const why = shown.find((version) => version.notKept)?.notKept ?? '';
  if (/an agent of the person's own/.test(why)) return 'These can be looked at, not tried: your own agent built them, and Last Word keeps only what its own Claude Code writes.';
  return `These can be looked at, not tried: ${plainBack(why)}.`;
}

/** A button that says more about what it does when the pointer rests on it. */
function titled(made: HTMLButtonElement, title: string): HTMLButtonElement {
  made.title = title;
  return made;
}

/** How many other wordings are asked for at once: from two to eight. */
const wordingsToAsk = (count: number): number => Math.min(8, Math.max(2, count));

/** Whether the caret is in an element that Space presses instead of typing into. */
function pressedBySpace(): boolean {
  const node = document.getSelection()?.anchorNode;
  const element = node instanceof Element ? node : node?.parentElement;
  return !!element?.closest('button, summary');
}

/** Whether what is typed in an element goes into it as text: a field, or something editable. */
function takesTyping(target: EventTarget | null): target is HTMLElement {
  return target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
}

function clip(text: string, length = 60): string {
  const flat = normalize(text);
  return flat.length > length ? `${flat.slice(0, length - 1)}…` : flat;
}

/** What a person would call an element of each kind. */
const NAMES: Record<string, string> = {
  p: 'this paragraph',
  a: 'this link',
  button: 'this button',
  li: 'this list item',
  ul: 'this list',
  ol: 'this list',
  img: 'this image',
  table: 'this table',
  td: 'this cell',
  th: 'this cell',
  input: 'this field',
  textarea: 'this field',
  select: 'this field',
  label: 'this label',
  blockquote: 'this quote',
  nav: 'this navigation',
  form: 'this form',
  header: 'this header',
  footer: 'this footer',
  section: 'this section',
  article: 'this section',
  main: 'this page’s content',
};

/** What a person would call an element, for the label that says what a note will be pinned to. */
function nameOf(element: Element): string {
  const tag = element.localName;
  if (/^h[1-6]$/.test(tag)) return 'this heading';
  return NAMES[tag] ?? 'this part';
}

/**
 * Whether what an agent made of a note waits for the person's yes or no. Until they resolve it,
 * reject it or answer it, the note is unfinished: it keeps its marker and is not cleared with the rest.
 */
const toDecide = (edit: Edit): boolean => edit.kind === 'note' && !aboutPage(edit) && edit.status === 'landed' && !edit.undo;

/** Whether the dev server starts Claude Code for what is sent: it is switched on, and not known to be missing. */
const startsClaudeCode = (agent: HubState['agent']): boolean => !!(agent.own?.enabled && agent.own.available !== false);

/** Whether a clip the person recorded for a note, now or before, caught something moving: the note is about movement. */
const aboutMovement = (edit: Edit): boolean => [edit.clip, ...(edit.thread ?? []).map((turn) => turn.clip)].some((clip) => !!clip?.motion?.movements.length);

/** Whether a note has been answered by an agent, so that the person can answer back. */
const answered = (edit: Edit): boolean => edit.kind === 'note' && !aboutPage(edit) && (edit.status === 'landed' || edit.status === 'failed');

function statusLine(edit: Edit, agent: HubState['agent']): string {
  const versions = versionsLine(edit);
  if (versions) return versions;
  switch (edit.status) {
    case 'pending':
      return 'Not sent yet';
    case 'sent':
      // A retyped text may yet be written by the dev server itself: it is the agent's once the hub says why.
      if (edit.kind === 'text' && !edit.notWritten) return 'Sent';
      if (agent.waiting) return 'Sent. Your agent is picking it up';
      if (agent.own?.enabled && agent.own.available) return 'Sent. Claude Code is starting';
      return agent.connected ? 'Sent. Waiting for your agent' : 'Sent. No agent is there to take it';
    case 'working':
      return edit.undo ? 'The agent is putting it back' : 'The agent is working on it';
    case 'applied':
      return 'Changed in the code. Checking the page';
    case 'landed':
      if (edit.stopped) return 'Stopped. The code has its changes';
      if (edit.undo) return edit.direct ? 'Put back by Last Word' : 'Put back, says the agent';
      if (edit.confirmedBy === 'agent') return 'Done, says the agent';
      if (edit.direct) return edit.confirmedBy === 'page' ? 'Landed. Written straight into the code' : 'Written into the code. Checking the page';
      return edit.confirmedBy === 'page' ? 'Landed. The page shows it' : 'Landed. Found in the code';
    case 'failed':
      return edit.undo ? 'Could not be put back' : 'Could not be done';
    case 'mismatch':
      return 'The page shows something else';
  }
}

function summary(edit: Edit): Child[] {
  if (edit.kind === 'note') {
    if (!edit.undo) return [clip(edit.note ?? '')];
    // A note that was turned down asks for nothing in words: it is known by what was asked last.
    const asked = (edit.thread ?? []).filter((turn) => turn.by === 'person' && turn.text);
    return [asked.length ? `Rejected: ${clip(asked[asked.length - 1].text, 40)}` : 'Rejected'];
  }
  if (normalize(edit.before) === normalize(edit.after)) return [`Changed inside “${clip(edit.before, 40)}”`];
  return [h('s', null, clip(edit.before, 28)), ` → ${clip(edit.after, 34)}`];
}

/** The state that says most about a group of edits: what went wrong first, then what is on its way. */
function toneOf(edits: Edit[]): Edit['status'] {
  const has = (...statuses: Edit['status'][]): boolean => edits.some((edit) => statuses.includes(edit.status));
  if (has('failed', 'mismatch')) return 'failed';
  if (has('working', 'applied')) return 'working';
  if (has('sent')) return 'sent';
  if (has('pending')) return 'pending';
  return 'landed';
}

/** Scrolls the list of a card, if it must, so that a note's box to answer in and the buttons under it are in view. */
function showAnswer(box: HTMLElement): void {
  const list = box.closest<HTMLElement>('.items');
  const item = box.closest<HTMLElement>('.item');
  if (!list || !item) return;
  const end = list.getBoundingClientRect().top + list.clientTop + list.clientHeight - parseFloat(getComputedStyle(list).paddingBottom);
  const below = item.getBoundingClientRect().bottom - end;
  if (below > 0) list.scrollTop += Math.ceil(below);
}

/** One wording of a text, with what changed marked: struck out in the old one, underlaid in the new. */
function marked(pieces: Piece[], as: 'del' | 'ins'): Child[] {
  return pieces.map((piece) => (piece.kind === 'changed' ? h(as, null, piece.text) : piece.kind === 'gap' ? h('span', { class: 'gap' }, piece.text) : piece.text));
}

/** Sets the size of a box, leaving the page alone when nothing changed. */
function size(box: HTMLElement, width: number, height: number): void {
  const next = `${Math.round(width)}x${Math.round(height)}`;
  if (box.dataset.size === next) return;
  box.dataset.size = next;
  box.style.width = `${Math.round(width)}px`;
  box.style.height = `${Math.round(height)}px`;
}

interface Target {
  block: HTMLElement;
  /** The framework's text node the person pointed at, when there is one. */
  node: Text | null;
}

interface Pop {
  kind: 'items' | 'note' | 'wordings';
  /** The element the popover is attached to. Null puts it above the agent's card. */
  element: Element | null;
  /** The edits the card of an element is about. */
  ids?: readonly string[];
  /** Where on screen what it is about is. Null closes it. */
  rect: () => DOMRect | null;
  /** Called when edits or agent state change while the popover is open. */
  update?: () => void;
  close?: () => void;
  /** Called when the person clicks somewhere else, before it closes. */
  leave?: () => void;
  /** Keys pressed while the caret is nowhere in the editor. Returns whether the key was used. */
  key?: (event: KeyboardEvent) => boolean;
  /** Whether what it is about fills its line, so that the popover can go beside it. */
  wide?: boolean;
  /** The room that versions being compared take on the page, around their element's box, which the card keeps clear of. */
  compared?: (element: DOMRect) => DOMRect | null;
  /** For other wordings: the request whose answers it shows. */
  request?: () => string | null;
}

/** One marker on the page: everything changed or noted on one element. */
interface Marker {
  key: Element;
  pin: Pin;
  button: HTMLButtonElement;
  nodes: (HTMLElement | Text)[];
  /** Whether what it marks holds blocks of its own, such as a card, rather than lines of text. */
  boxed: boolean;
  ids: string[];
  /** Other wordings that wait to be picked from, each with the text it is for. */
  wordings: Wording[];
  sig: string;
  /** How wide its button is, 0 until it is measured: once it is shown, and again whenever what it holds changes. */
  wide: number;
}

interface Wording {
  request: VariationRequest;
  node: Text;
}

/**
 * What the head of the agent's card can say in less room, and what was last fitted. Its words are shown
 * whole or not at all: first the agent's own words give way, then the word on its Stop button, and then
 * the later parts of where the changes stand are counted together.
 */
interface HeadFit {
  count: HTMLElement;
  /** Where the changes stand, whole and part by part. */
  summary: string;
  parts: { text: string; count: number }[];
  words: HTMLElement;
  /** The agent's words, and the shorter ones that may stand for them. */
  says: string[];
  stop: HTMLElement | null;
  /** The width it was fitted to: none while the card is hidden. */
  width: number;
}
/** How long a change that has landed says so on the page before its marker goes. */
const LANDED_MARK_MS = 2600;

/**
 * The box of a small thing that is held to the window at a point, such as the button of another tool.
 * Null when what is there is part of the page, or fills more of the window than a button would.
 */
function floatingAt(x: number, y: number, own: Element): DOMRect | null {
  let hit: Element | undefined = document.elementsFromPoint(x, y).find((element) => element !== own && !own.contains(element));
  // Tools often draw inside a shadow root: look into the ones that can be looked into.
  for (let depth = 0; hit?.shadowRoot && depth < 4; depth++) {
    const inner = hit.shadowRoot.elementsFromPoint(x, y).find((element) => element !== hit && hit?.shadowRoot?.contains(element));
    if (!inner) break;
    hit = inner;
  }
  for (let at: Element | null = hit ?? null; at && at !== document.body && at !== document.documentElement; ) {
    if (getComputedStyle(at).position === 'fixed') {
      const rect = at.getBoundingClientRect();
      return rect.width > 0 && rect.width <= 160 && rect.height <= 160 ? rect : null;
    }
    const root = at.getRootNode();
    at = at.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
  }
  return null;
}

/** What the pointer is over at a point: a text and the block it is in, or else the nearest element with a place in the code. */
function targetAt(x: number, y: number): Target | null {
  const hit = textAt(x, y);
  if (hit) {
    const clone = cloneOf(hit.node);
    const block = clone ?? blockFor(hit.node);
    if (block && block !== document.body) return { block, node: clone ? null : hit.node };
  }
  const element = document.elementFromPoint(x, y);
  if (!element || inUi(element)) return null;
  const clone = cloneOf(element);
  if (clone) return { block: clone, node: null };
  // The padding of a button or heading still means its text: its own, or else the only text in it.
  let node: Text | undefined = directTextNodes(element)[0];
  if (!node) {
    const texts = textNodesIn(element).filter((text) => !cloneOf(text));
    if (texts.length === 1) node = texts[0];
  }
  if (node) {
    const block = blockFor(node);
    if (block && block !== document.body) return { block, node };
  }
  const block = element.closest<HTMLElement>(`[${STAMP_ATTR}]`);
  if (!block || block === document.body || block === document.documentElement) return null;
  return { block, node: null };
}

/** Whether a target is a text that can be retyped, or the copy it is retyped in. */
function isText(target: Target): boolean {
  return !!target.node || target.block.hasAttribute(CLONE_ATTR);
}

/**
 * Whether something that stays put while the page scrolls, such as a header
 * that sticks or a dialog's backdrop, lies over a point of an element.
 */
function covered(anchor: Element, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) return false;
  const top = document.elementsFromPoint(x, y).find((element) => !inUi(element));
  if (!top || top === anchor || top.contains(anchor) || anchor.contains(top)) return false;
  for (let element: Element | null = top; element && !element.contains(anchor); element = element.parentElement) {
    const position = getComputedStyle(element).position;
    if (position === 'fixed' || position === 'sticky') return true;
  }
  return false;
}

/** The part of the screen a marker's edits take up, with the marker itself when it is shown: what the card it opens keeps clear of. */
function markedRect(marker: Marker): DOMRect | null {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  const take = (rect: DOMRect): void => {
    left = Math.min(left, rect.left);
    top = Math.min(top, rect.top);
    right = Math.max(right, rect.right);
    bottom = Math.max(bottom, rect.bottom);
  };
  for (const node of marker.nodes) {
    const rect = rectOf(node);
    if (rect && (rect.width || rect.height)) take(rect);
  }
  if (left === Infinity) return null;
  if (marker.pin.shown) {
    const own = marker.button.getBoundingClientRect();
    if (own.width) take(own);
  }
  return new DOMRect(left, top, right - left, bottom - top);
}

/** A marker's height, and its width with one glyph (`.marker` in `styles.ts`). */
const MARKER_SIZE = 22;
/** How wide a marker is with the spinner or the tick beside its glyph. */
const WIDE_MARKER = 38;

/** Whether an element holds blocks of its own, such as a card, rather than lines of text. */
function holdsBlocks(element: HTMLElement): boolean {
  for (const child of element.children) {
    const display = getComputedStyle(child).display;
    if (display !== 'none' && display !== 'contents' && !display.startsWith('inline')) return true;
  }
  return false;
}

/**
 * Where a marker `wide` pixels wide goes, so that it hides none of the words it marks: past the end of their
 * last line, a little apart, where their block or the one it is in leaves room for it; else over the end of
 * their first line, above them.
 * On something that holds blocks of its own, such as a card, it sits on the top edge near the right corner,
 * over the padding. It stays inside the window from side to side. The place follows from the layout alone,
 * never from where the pointer is; the pin holds it to the element while the page scrolls.
 */
function markerSpot(marker: Marker, wide: number): { left: number; top: number } | null {
  const width = window.innerWidth;
  const held = (left: number, top: number): { left: number; top: number } => ({
    left: Math.round(Math.max(4, Math.min(left, width - wide - 4))),
    top: Math.round(top),
  });
  const block = marker.key.isConnected ? marker.key.getBoundingClientRect() : null;
  const onEdge = block?.width ? held(block.right - wide - 10, block.top - MARKER_SIZE / 2) : null;
  if (marker.boxed && onEdge) return onEdge;
  const rects: DOMRect[] = [];
  const range = document.createRange();
  for (const node of marker.nodes) {
    if (!node.isConnected) continue;
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) if (rect.width && rect.height) rects.push(rect);
  }
  // Nothing of it is drawn as text, such as an image: it is marked like a box.
  if (!rects.length) return onEdge;
  /** The line a box of text is on: those whose middle lies within its height. */
  const line = (of: DOMRect): { end: number; top: number; bottom: number } => {
    const on = rects.filter((rect) => rect.top + rect.height / 2 > of.top && rect.top + rect.height / 2 < of.bottom);
    return { end: Math.max(...on.map((rect) => rect.right)), top: Math.min(...on.map((rect) => rect.top)), bottom: Math.max(...on.map((rect) => rect.bottom)) };
  };
  const last = line(rects.reduce((low, rect) => (rect.bottom > low.bottom + 0.5 ? rect : low)));
  // Beside its block there is room up to the edge of the block it is in: a card's padding, or a column's margin.
  const around = block && marker.key.parentElement?.getBoundingClientRect();
  const room = Math.min(width - 4, Math.max(block?.right ?? 0, around?.right ?? 0) || width);
  const gap = 4;
  // Room is kept for a marker with the spinner or the tick beside its glyph, so that it stays put when it widens.
  if (last.end + gap + Math.max(wide, WIDE_MARKER) <= room) return held(last.end + gap, (last.top + last.bottom) / 2 - MARKER_SIZE / 2);
  const first = line(rects.reduce((upper, rect) => (rect.top < upper.top - 0.5 ? rect : upper)));
  return held(first.end - wide, first.top - MARKER_SIZE - 2);
}

/** Whether an element fills its line, so that what is beside it is not the rest of its sentence. */
function fillsLine(element: Element): boolean {
  return !getComputedStyle(element).display.startsWith('inline');
}

/**
 * Makes a card grow, as it comes in, from its own point nearest the middle of the part of the page it belongs to.
 * `box` is the card's pin, measured before it was placed: the pin is as large as the card, and reading the card
 * itself after the pin has moved would make the browser lay out the page again on every frame.
 */
function arriveFrom(card: HTMLElement, at: { left: number; top: number }, from: DOMRect, box: DOMRect): void {
  const x = Math.round(Math.min(Math.max(from.left + from.width / 2 - at.left, 0), Math.round(box.width)));
  const y = Math.round(Math.min(Math.max(from.top + from.height / 2 - at.top, 0), Math.round(box.height)));
  const origin = `${x}px ${y}px`;
  if (card.style.transformOrigin !== origin) card.style.transformOrigin = origin;
}

class Editor {
  private readonly session: Session;
  private readonly host = document.createElement(HOST_TAG);
  private readonly root: ShadowRoot;
  private readonly pins: Pins;

  private readonly hoverOutline = h('div', { class: 'outline hover' });
  private readonly activeOutline = h('div', { class: 'outline active' });
  private readonly tag = h('div', { class: 'tag' });
  /** The card beside the text that is being retyped or is picked. */
  private readonly sheet = h('div', { class: 'surface sheet edit' });
  private readonly popover = h('div', { class: 'surface popover' });
  private readonly hoverPin: Pin;
  private readonly activePin: Pin;
  private readonly tagPin: Pin;
  private readonly sheetPin: Pin;
  private readonly popPin: Pin;
  /** "Hold to see before" on the card of a change, and the picture of how an element looked. */
  private readonly peek: Peek;
  /** Which version of a note is on show over its element. */
  private readonly flip: Flip;
  /** The notes whose trial this page has shown the card of: a page loaded again during a trial opens it once more. */
  private readonly resumed = new Set<string>();
  /**
   * The note whose card was last open on a version this tab tries, kept for as long as the tab is: a page loaded
   * again opens that card once more, and not one the person had closed, which leaves the version in the code.
   */
  private trialCard = ((): string => {
    try {
      return sessionStorage.getItem(TRIAL_CARD) ?? '';
    } catch {
      return '';
    }
  })();
  /** Set while a card closes because its element was replaced, not because the person closed it. */
  private redrawn = false;
  /** Explanations of the editor's own buttons. */
  private readonly tips: Tips;
  /** Reads again whether the page is light or dark, which all the editor draws follows. */
  private readonly readTone: () => void;

  /** The tools, down a side edge of the window: the right one, over the agent's card, until the person drags them. */
  private readonly rail = new Rail(
    (mode) => this.setMode(mode),
    (side) => this.dockPlace.topIn(side),
  );
  /** The agent's card, on the bottom edge (the right corner until the person drags it): its state, what waits to be sent, the conversation and a place to write. */
  private readonly head = h('div', { class: 'head' });
  private readonly changesTop = h('div', { class: 'top' });
  private readonly changesList = h('div', { class: 'list' });
  private readonly changesPane = h('div', { class: 'pane' }, this.changesTop, this.changesList);
  private readonly feed = h('div', { class: 'feed' });
  private readonly help = h('div', { class: 'help' });
  private readonly agentPane = h('div', { class: 'pane' }, this.feed, this.help);
  private readonly thread = h('div', { class: 'thread' }, this.changesPane, this.agentPane);
  private readonly sendAll = h('div');
  /** Records the page for a clip, and stops it: one recording at a time, from whichever box asked. */
  private readonly recorder = new ClipRecorder();
  /** A clip recorded for the message about the page, until it is sent with it. */
  private readonly messageClip = new ClipSlot(
    this.recorder,
    this.clipHost(() => this.message.focus({ preventScroll: true })),
  );
  private readonly message = h('textarea', { placeholder: 'Ask for a change on this page…', rows: 2, 'aria-label': 'Message for the agent' });
  private readonly controls = h('div', { class: 'controls' });
  private readonly plane = sendButton(() => this.sendMessage());
  private readonly composer = h(
    'div',
    { class: 'composer' },
    this.messageClip.el,
    this.message,
    h('div', { class: 'under' }, this.controls, this.messageClip.control(true), this.plane),
  );
  private readonly dock = h('div', { class: 'dock' }, this.head, this.thread, this.sendAll, this.composer);
  /** Where the agent's card sits on the bottom edge, and moving it there by its head. */
  private readonly dockPlace = new DockPlace(
    this.dock,
    this.head,
    () => this.open,
    () => this.loop(),
  );
  /** Where the cards and the label beside a part of the page go. They keep clear of the agent's card. */
  private readonly spots = new Spots(
    () => this.pins.settled,
    () => (this.dock.offsetHeight ? this.dock.getBoundingClientRect() : null),
  );
  private readonly toastBox = h('div', { class: 'surface toast' });
  /** All that is left of the editor while it is hidden: a small button that brings it back. */
  private readonly launcher = h('button', { class: 'launcher', type: 'button', onclick: () => this.setOpen(true) });

  /** Whether the editor's own interface is in sight. Hidden, the page looks as it does without the editor. */
  private open = false;
  private mode: Mode = 'off';
  private hover: Target | null = null;
  private hoverInfo: { text: string; locked: boolean } | null = null;
  /** A text that cannot be retyped, picked to leave a note on or to look up. */
  private selected: HTMLElement | null = null;
  /** The framework's text node the person is working on. */
  private focusText: Text | null = null;
  /** The card that is open on an element, or above the agent's card. */
  private pop: Pop | null = null;
  /** Whether the agent's card is open, and which of its two parts it shows: the list of changes, or the conversation. */
  private panelOpen = false;
  private tab: 'changes' | 'agent' = 'changes';
  private markers = new Map<Element, Marker>();
  /** Edits this page has seen before they landed, and when it first saw each one landed. */
  private unfinished = new Set<string>();
  private landedAt = new Map<string, number>();
  /** Landed edits whose marker is back because the person asked to see them. */
  private revealed = new Set<string>();
  /** What the person has typed in answer to a note and not sent, by the note. It outlasts the card it was typed in. */
  private drafts = new Map<string, string>();
  /** What the person has recorded to go with an answer to a note, by the note. It outlasts the card, like the words. */
  private answerClips = new Map<string, ClipSlot>();
  /** The mode that was on when a recording began, to be on again when it ends. */
  private modeBeforeClip: Mode = 'off';
  /** Where the editor gets the pictures of a clip the hub keeps. */
  private readonly api: HubClient;
  private readonly pictures: ClipPictures;
  private fadeTimer = 0;
  /** Whether each change goes to the agent as soon as it is made. */
  private live = false;
  private liveTimer = 0;
  /** Edits the person took back, which sending by itself leaves alone. */
  private held = new Set<string>();
  private sigs: Record<string, string> = {};
  private idents = new WeakMap<object, number>();
  private identCount = 0;
  /** How many other wordings are asked for. */
  private wordingCount = 4;
  private headFit: HeadFit | null = null;
  /** Whether the menu for the model and the effort is open. */
  private pickerOpen = false;
  /** The line of the controls (`data-line`) that gets the keyboard when they are drawn again: the one that had it, or the one a press gave it to. */
  private focusLine: string | null = null;
  /** Whether the menu was already there the last time it was drawn: only a menu that opens comes in with a movement. */
  private pickerDrawn = false;
  /** Where the button was last put: the card's place, and how far from its edge, further when something else is there. */
  private launcherAt = '';
  private toastTimer = 0;
  /** Whether `place()` runs on every frame. */
  private looping = false;
  /** A press on the editor's own interface that is not let go yet, and whether something waits to be drawn at the release. */
  private pressed = false;
  private stale = false;
  private pressTimer = 0;
  private frames = 0;
  /** What the page's root element should say the pointer does, or null for nothing. */
  private cursor: string | null = null;
  /** Where the pointer was last seen, while it is over the page. */
  private pointer: { x: number; y: number } | null = null;
  /** Whether the page was moving the last time things were placed. */
  private wasMoving = false;
  /** How often the editor's element was moved to come after a layer the page added: not for ever. */
  private remounts = 0;
  /** Counts clicks that start retyping, so that one that waited is dropped when another came meanwhile. */
  private activations = 0;

  constructor(config: ClientConfig) {
    const api = new HubClient(config);
    this.api = api;
    this.pictures = new ClipPictures((file) => api.clipPicture(file));
    this.session = new Session(api, { changed: () => this.render(), notify: (message) => this.toast(message) });

    this.root = this.host.attachShadow({ mode: 'open' });
    this.tips = new Tips(this.root, (name) => this.explain(name));
    // An element the editor made is its own to name. One of the page's is, once React has it.
    // A button on a pin is explained like one in this root.
    this.pins = new Pins(
      this.host,
      css,
      (element) => !!cloneOf(element) || this.session.settledFor(element),
      (root) => this.tips.watch(root),
    );
    this.pins.style(this.root);
    // Pins are children of the editor's element, and show through this slot.
    this.root.append(h('slot'), this.dock, this.toastBox, this.rail.el, this.launcher, this.recorder.el, this.tips.el);
    this.hoverPin = this.pins.create(1, true);
    this.activePin = this.pins.create(2, true);
    this.tagPin = this.pins.create(3, true);
    // A card that belongs to a part of the page lies over the agent's card where the two meet.
    this.sheetPin = this.pins.create(200);
    this.popPin = this.pins.create(201);
    this.peek = new Peek(this.pins, this.popover, this.popPin, this.host, () => this.render());
    this.flip = new Flip(this.session, this.peek);
    this.hoverPin.root.append(this.hoverOutline);
    this.activePin.root.append(this.activeOutline);
    this.tagPin.root.append(this.tag);
    this.sheetPin.root.append(this.sheet);
    this.popPin.root.append(this.popover);
    document.head.append(h('style', { [STYLE_ATTR]: true }, pageCss));
    this.mount();
    // One tone for all the editor draws, light or dark, read from the page. The attributes the editor itself
    // puts on the page's root element change nothing of it.
    this.readTone = watchTone(this.host, (name) => name.startsWith('data-lw'), (dark) => this.host.toggleAttribute(DARK_ATTR, dark));

    onEnter(this.message, () => this.sendMessage());
    this.message.addEventListener('input', () => this.fitMessage());

    // The page must not react to what happens inside the editor's own interface.
    const own = ['keydown', 'keyup', 'keypress', 'input', 'click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'wheel', 'focusin', ...HOVER_EVENTS];
    for (const type of own) {
      this.host.addEventListener(type, (event) => {
        if (type === 'keydown') this.onUiKey(event as KeyboardEvent);
        if (type === 'pointerdown') this.hold();
        event.stopPropagation();
      });
    }
    const capture = { capture: true } as const;
    for (const type of ['pointerup', 'pointercancel']) {
      // The click comes right after the release, in the same turn: wait for it.
      window.addEventListener(type, () => this.pressed && window.setTimeout(() => this.release(), 0), capture);
    }
    // A modal from a UI library marks everything outside it as hidden or inert, and pulls
    // focus back when it leaves the modal. The editor is not part of the page: it stays
    // reachable, and the page does not hear focus moving into it.
    new MutationObserver(() => this.keepReachable()).observe(this.host, { attributeFilter: SHUT_OUT });
    for (const type of ['focusin', 'focusout']) {
      window.addEventListener(
        type,
        (event) => {
          const other = (event as FocusEvent).relatedTarget as Node | null;
          if (inUi(event.target as Node) || (type === 'focusout' && inUi(other))) event.stopImmediatePropagation();
        },
        capture,
      );
    }
    window.addEventListener('mousemove', (event) => this.onMove(event), capture);
    document.documentElement.addEventListener('mouseleave', () => (this.pointer = null));
    // While the editor is on, the page holds still under the pointer. A menu that moves focus
    // to the item the pointer is over, or a tooltip that closes when the pointer leaves it,
    // would otherwise take the text away from the person typing it.
    for (const type of HOVER_EVENTS) {
      window.addEventListener(
        type,
        (event) => {
          if (this.on && !inUi(event.target as Node)) event.stopPropagation();
        },
        capture,
      );
    }
    window.addEventListener('mousedown', (event) => this.onDown(event), capture);
    for (const type of ['click', 'auxclick', 'dblclick', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'touchend', 'submit', 'dragstart', 'drop', 'contextmenu']) {
      window.addEventListener(type, (event) => this.onBlocked(event), capture);
    }
    window.addEventListener('keydown', (event) => this.onKey(event), capture);
    // What else is in the button's corner is looked at again when the window changes, and now and then:
    // the button of another tool is put there whenever that tool is ready.
    window.addEventListener('resize', () => {
      // A window that became too narrow for three places has the card in its right corner, and one that widened has it back where it was put.
      this.dockPlace.place();
      this.stepAside();
      // The tools keep their share of the way down a window that changed its size.
      this.loop();
    });
    window.setInterval(() => this.stepAside(), 1500);
    // The card grows when it is opened and when a long message is typed: the tools make room.
    new ResizeObserver(() => {
      this.fitHead();
      this.loop();
    }).observe(this.dock);
    window.addEventListener('keyup', (event) => this.onKeyOther(event), capture);
    window.addEventListener('keypress', (event) => this.onKeyOther(event), capture);
    window.addEventListener('paste', (event) => this.onPaste(event), capture);
    // Words hidden from the eye in the text being retyped are kept, whatever is selected around them.
    window.addEventListener('beforeinput', (event) => keepUnseen(this.typedIn(event), event as InputEvent), capture);
    window.addEventListener('compositionstart', (event) => beforeComposing(this.typedIn(event)), capture);
    window.addEventListener('cut', (event) => cutFrom(this.typedIn(event), event), capture);

    api.subscribe(
      (state) => {
        const back = !this.session.online;
        this.session.setState(state);
        // A hub that is back may have the pictures it could not give while it was away.
        if (back) this.pictures.again();
      },
      () => this.session.setOffline(),
      this.session.tab,
      location.pathname,
    );
    try {
      this.live = localStorage.getItem('lastword:live') === '1';
      this.open = localStorage.getItem('lastword:open') === '1';
      this.rail.restore();
      this.dockPlace.restore();
      const mode = sessionStorage.getItem('lastword:mode');
      if (this.open && (mode === 'edit' || mode === 'note')) this.setMode(mode);
    } catch {
      // Storage can be blocked; the editor then starts hidden and switched off.
    }
    this.render();
  }

  private get on(): boolean {
    return this.mode !== 'off';
  }

  /** Keeps the interface in the page: above a modal dialog when one is open, and after everything else. */
  private mount(): void {
    const modals = [...document.querySelectorAll('dialog[open]')].filter((dialog) => dialog.matches(':modal'));
    const parent = modals[modals.length - 1] ?? document.body;
    if (this.host.parentNode !== parent) {
      parent.append(this.host);
      this.pins.retry();
      return;
    }
    // A layer the page adds after the editor's element, as UI libraries do for a menu or a dialog,
    // can only hold a pin when the editor's element comes after it. Moving the element takes the
    // caret out of it, so it stays put while the person is typing in it.
    let later = this.host.nextElementSibling;
    while (later && /^(script|style|link|template|noscript)$/.test(later.localName)) later = later.nextElementSibling;
    if (!later || this.pressed || this.remounts >= 40 || this.host.contains(document.activeElement)) return;
    this.remounts++;
    parent.append(this.host);
    this.pins.retry();
  }

  private keepReachable(): void {
    for (const name of SHUT_OUT) {
      if (this.host.hasAttribute(name)) this.host.removeAttribute(name);
    }
  }

  // ---- Mode ----

  /**
   * Shows the editor's interface, or hides all of it but the button that brings it back.
   * Hidden, nothing of the editor lies over the page and the page is used as it is;
   * what was changed and not yet sent still reads the new way.
   */
  private setOpen(open: boolean): void {
    if (this.open === open) return;
    this.open = open;
    remember('lastword:open', open ? '1' : '0');
    // A page can change its colours in ways nothing tells of, such as a rule of its style sheets: called, the
    // editor looks again.
    if (open) this.readTone();
    if (!open) {
      // Hidden, the editor shows no version: one tried in the code comes out.
      this.session.endTrials();
      // A note that was being written is kept, as when the person clicks on.
      this.pop?.leave?.();
      this.putAway();
    }
    this.render();
  }

  /** Closes everything of the editor that lies over the page, and switches its mode off: what hiding it does. */
  private putAway(): void {
    this.setMode('off');
    this.closePopover();
    this.tips.hide();
    this.panelOpen = false;
    this.pickerOpen = false;
    this.revealed.clear();
    const focused = this.root.activeElement;
    if (focused instanceof HTMLElement) focused.blur();
  }

  private setMode(mode: Mode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    remember('lastword:mode', mode, true);
    this.session.commit();
    this.hover = null;
    this.hoverInfo = null;
    this.selected = null;
    this.focusText = null;
    if (this.pop && this.pop.kind !== 'items') this.closePopover();
    this.showCursor(mode === 'off' ? null : mode === 'note' ? 'note' : 'pick');
    this.render();
  }

  /**
   * Says on the page's root element what the pointer would do, which the page's style sheet
   * turns into a cursor. On a page the server rendered, React hydrates that element too,
   * so the mark waits for it like every other: `place()` asks again each frame.
   */
  private showCursor(cursor: string | null): void {
    this.cursor = cursor;
    const root = document.documentElement;
    if (root.getAttribute(MODE_ATTR) === cursor) return;
    if (cursor === null) root.removeAttribute(MODE_ATTR);
    else if (this.session.settledFor(root)) root.setAttribute(MODE_ATTR, cursor);
  }

  // ---- Pointing ----

  private onMove(event: MouseEvent): void {
    this.pointer = { x: event.clientX, y: event.clientY };
    if (!this.on) return;
    if (inUi(event.target as Node) || this.typedIn(event)) {
      this.setHover(null);
      return;
    }
    this.setHover(targetAt(event.clientX, event.clientY));
  }

  /** After a scroll the pointer is over something else, though it did not move and no event says so. */
  private hoverAgain(): void {
    if (!this.on || !this.pointer) return;
    const { x, y } = this.pointer;
    const under = document.elementFromPoint(x, y);
    if (!under || inUi(under) || this.session.active?.clone.contains(under)) this.setHover(null);
    else this.setHover(targetAt(x, y));
  }

  private setHover(found: Target | null): void {
    // Retyping is for text. Anything can carry a note.
    const target = found && this.mode === 'edit' && !isText(found) ? null : found;
    const same = target?.block === this.hover?.block && target?.node === this.hover?.node;
    if (same) return;
    this.hover = target;
    this.hoverInfo = null;
    if (this.mode === 'note') {
      this.showCursor('note');
      if (target) this.hoverInfo = { text: `Note on ${nameOf(target.block)}`, locked: false };
      return;
    }
    if (!target || target.block === this.selected) {
      this.showCursor('pick');
      return;
    }
    this.showCursor('text');
    const node = target.node;
    if (!node) return;
    const show = (kind: string | undefined): void => {
      if (this.hover?.node !== node || kind !== 'data') return;
      this.hoverInfo = { text: 'Data, not written in your code', locked: true };
      this.showCursor('locked');
    };
    const known = this.session.known(node);
    if (known) show(known.kind);
    else void this.session.resolve([node]).then((found) => show(found.get(node)?.kind));
  }

  private onDown(event: MouseEvent): void {
    this.leavePicker(event);
    if (inUi(event.target as Node)) return;
    if (!this.on) {
      // A popover left open from a marker closes when the person goes back to the page, but for the card of a
      // version being tried: the page is there to be used then.
      if (this.pop && !this.trying()) {
        this.pop.leave?.();
        this.closePopover();
        this.render();
      }
      return;
    }
    const active = this.session.active;
    if (this.typedIn(event)) {
      // The browser places the caret; the page hears nothing.
      event.stopPropagation();
      this.closePopover();
      return;
    }
    event.stopPropagation();
    event.preventDefault();
    if (event.button !== 0) return;
    this.pop?.leave?.();
    this.closePopover();
    this.panelOpen = false;
    const target = targetAt(event.clientX, event.clientY);
    if (active) this.session.commit();
    this.selected = null;
    this.focusText = null;
    if (!target) {
      this.render();
    } else if (event.altKey) {
      this.openInEditor(target.node ?? target.block);
      this.render();
    } else if (this.mode === 'note') {
      this.openNote(target.block);
      this.render();
    } else {
      void this.activate(target, { x: event.clientX, y: event.clientY });
    }
  }

  /** While the editor is on, the page does not get clicks: links do not navigate and buttons do not fire. */
  private onBlocked(event: Event): void {
    if (!this.on || inUi(event.target as Node)) return;
    event.stopPropagation();
    const typing = !!this.typedIn(event);
    if (cancelsDefault(event.type, typing)) event.preventDefault();
  }

  /** Starts retyping what was clicked, or picks it when it is data that cannot be retyped. */
  private async activate(target: Target, point?: { x: number; y: number }): Promise<void> {
    const turn = ++this.activations;
    const { block, node } = target;
    if (!isText(target)) {
      this.render();
      return;
    }
    if (this.session.busy(block)) {
      this.toast('The agent is working on this. You can change it again once it has landed.');
      this.render();
      return;
    }
    if (node && (await this.session.isAllData(block))) {
      if (turn !== this.activations) return;
      this.selected = block;
      this.focusText = node;
      this.render();
      return;
    }
    if (turn !== this.activations) return;
    this.focusText = node;
    const active = this.session.begin(block);
    active.clone.focus({ preventScroll: true });
    const hit = point ? textAt(point.x, point.y) : null;
    const selection = document.getSelection();
    if (hit && active.clone.contains(hit.node) && selection) selection.collapse(hit.node, hit.offset);
    else placeCaret(active.clone, (active.clone.textContent ?? '').length);
    this.setHover(null);
    this.render();
  }

  // ---- Keys ----

  private onKey(event: KeyboardEvent): void {
    if (this.recorder.on) {
      // While the page is recorded it hears every key, but the one that stops the recording.
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.recorder.stop();
      }
      return;
    }
    // Whether this keyboard types with the key that shows and hides the editor: a letter, or an accent for the next one.
    const typesWithL = event.key === 'Dead' || /^\p{L}$/u.test(event.key.replace(/^l$/i, ''));
    if (inUi(event.target as Node)) {
      // A button of the editor's that has the focus does not take the mode keys away. A field of its does: there they type.
      const field = takesTyping(event.composedPath()[0]);
      const alt = event.altKey && !event.metaKey && !event.ctrlKey;
      const mode = alt && (event.code === 'KeyE' || event.code === 'KeyN' || event.code === 'KeyL');
      // The key that hides everything works in a field too, since that is where the caret is left after a message:
      // unless this keyboard types with it.
      const hides = alt && event.code === 'KeyL' && !typesWithL;
      if ((field && !hides) || !mode) return;
    }
    const typingElsewhere = takesTyping(event.target) && !cloneOf(event.target);
    const plainAlt = event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey;
    const chord = plainAlt && !typingElsewhere;
    // The key that shows and hides everything also works with the caret in a field of the app, where the mode keys are
    // left to the field: an app may put the caret in a field on every page.
    if (plainAlt && event.code === 'KeyL' && (!typingElsewhere || !typesWithL)) {
      event.preventDefault();
      event.stopPropagation();
      // Shown from a field of the app, the editor takes the keyboard, or its mode keys would type there.
      if (!this.open && typingElsewhere) (event.target as HTMLElement).blur();
      this.setOpen(!this.open);
      return;
    }
    if (chord && (event.code === 'KeyE' || event.code === 'KeyN')) {
      event.preventDefault();
      event.stopPropagation();
      const mode = event.code === 'KeyE' ? 'edit' : 'note';
      // A mode key brings a hidden editor back with that mode on.
      if (!this.open) {
        this.setOpen(true);
        this.setMode(mode);
      } else {
        this.setMode(this.mode === mode ? 'off' : mode);
      }
      return;
    }
    const mod = event.metaKey || event.ctrlKey;
    const active = this.session.active;

    if (event.key === 'Escape' && (this.on || this.pop || this.panelOpen || this.pickerOpen)) {
      event.preventDefault();
      event.stopPropagation();
      if (this.pickerOpen) this.pickerOpen = false;
      else if (this.pop) this.closePopover();
      else if (active) this.session.cancel();
      else if (this.selected) this.selected = null;
      else if (this.panelOpen) this.panelOpen = false;
      else this.setMode('off');
      this.render();
      return;
    }
    if (this.pop?.key && !active && !typingElsewhere && this.pop.key(event)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (!this.on) {
      // The key on the send button works while that button is there, whatever the mode.
      if (mod && event.key === 'Enter' && !typingElsewhere && this.open && this.changes().some((edit) => edit.status === 'pending')) {
        event.preventDefault();
        event.stopPropagation();
        void this.send();
      }
      return;
    }
    if (active) {
      event.stopPropagation();
      if (event.key === 'Enter') {
        // Text is retyped, not laid out: there are no line breaks to add.
        event.preventDefault();
        if (event.shiftKey) return;
        this.session.commit();
        if (mod) void this.send();
      } else if (event.key === 'Tab') {
        event.preventDefault();
        this.step(event.shiftKey ? -1 : 1);
      } else if (mod && !event.altKey && ['b', 'i', 'u', 'k'].includes(event.key.toLowerCase())) {
        // Nor is it made bold or turned into a link. That is asked for with a note.
        event.preventDefault();
      } else if (event.key === ' ' && !mod && !event.altKey && !event.isComposing && pressedBySpace()) {
        // A browser takes Space in a button for a press, and types nothing.
        event.preventDefault();
        typeInto(active.clone, ' ');
      } else if ((isMac ? event.metaKey : event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'a') {
        // All of the text that is seen: with words hidden from the eye at its start or end, the browser's own command fails.
        if (selectAllOf(active.clone)) event.preventDefault();
      }
      return;
    }
    if (typingElsewhere) return;
    if (mod && event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      void this.send();
    }
  }

  private onKeyOther(event: Event): void {
    if (!this.on || !this.session.active || inUi(event.target as Node)) return;
    event.stopPropagation();
    // Some browsers press a button when Space is let go, whatever became of the key going down.
    if ((event as KeyboardEvent).key === ' ' && pressedBySpace()) event.preventDefault();
  }

  private onUiKey(event: KeyboardEvent): void {
    if (event.key === 'Tab' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      // Past either end of the editor's interface, the keyboard goes round to the other end rather than into the page.
      // Hidden, the editor is its button alone, which the keyboard passes like any other of the page's.
      const to = this.open ? wrapsTo(this.root, event.composedPath()[0], event.shiftKey) : null;
      if (to) {
        event.preventDefault();
        to.focus({ preventScroll: true });
      }
      return;
    }
    if (event.key !== 'Escape') {
      // A button of the editor's that has the focus still lets the arrow keys step through what a popover shows.
      // Enter and Space are left to the button.
      if (!takesTyping(event.composedPath()[0]) && event.key !== 'Enter' && event.key !== ' ' && this.pop?.key?.(event)) event.preventDefault();
      return;
    }
    event.preventDefault();
    if (this.pickerOpen) {
      // Back to the button the menu came from, which keeps the keyboard.
      this.pickerOpen = false;
      this.focusLine = 'choice';
      this.render();
      return;
    }
    if (this.pop) {
      this.closePopover();
    } else {
      this.panelOpen = false;
      // The box for writing to the agent stays on screen. Left with Escape, it lets go of the keyboard.
      const focused = this.root.activeElement;
      if (focused instanceof HTMLElement && this.dock.contains(focused)) focused.blur();
    }
    this.session.active?.clone.focus({ preventScroll: true });
    this.render();
  }

  private onPaste(event: ClipboardEvent): void {
    const copy = this.typedIn(event);
    if (!copy) return;
    // Only the words are pasted, never the styling they came with.
    event.preventDefault();
    event.stopPropagation();
    const text = oneLine(event.clipboardData?.getData('text/plain') ?? '');
    if (text) typeInto(copy, text);
  }

  /** The copy that is being typed into, when an event happens in it. */
  private typedIn(event: Event): HTMLElement | null {
    const copy = this.session.active?.clone;
    return copy?.contains(event.target as Node) ? copy : null;
  }

  /** Moves on to the next or previous text on the page. */
  private step(direction: 1 | -1): void {
    const current = this.session.active?.block;
    this.session.commit();
    // In the order of the page, each once.
    const found = new Set<HTMLElement>();
    for (const node of textNodesIn(document.body)) {
      if (inUi(node) || cloneOf(node) || !node.parentElement?.getClientRects().length) continue;
      const block = blockFor(node);
      if (block) found.add(block);
    }
    const blocks = [...found];
    const index = current ? blocks.indexOf(current) : -1;
    const next = blocks[(index + direction + blocks.length) % blocks.length];
    if (!next) return;
    next.scrollIntoView({ block: 'nearest' });
    void this.activate({ block: next, node: textNodesIn(next)[0] ?? null });
  }

  // ---- Actions ----

  /** Changes and notes, without the messages written to the agent, which live in the conversation. */
  private changes(): Edit[] {
    return this.session.state.edits.filter((edit) => !aboutPage(edit));
  }

  /** How many changes stand where, and how many wait for the person: the button and the agent's card each say it their way. */
  private tally(): { edits: Edit[]; pending: number; sent: number; moving: number; checking: number; bad: number; toPick: number; decide: number } {
    const edits = this.changes();
    const count = (...statuses: Edit['status'][]): number => edits.filter((edit) => statuses.includes(edit.status)).length;
    return {
      edits,
      pending: count('pending'),
      sent: count('sent'),
      moving: count('working'),
      // The agent is done with these: the page has yet to show them.
      checking: count('applied'),
      bad: count('failed', 'mismatch'),
      toPick: this.session.state.variations.filter((request) => request.status === 'done').length,
      // What an agent made of a note waits for the person like a wording that is there to pick.
      decide: edits.filter(toDecide).length,
    };
  }

  /** Whether anything is there to take what is sent. */
  private agentThere(): boolean {
    const agent = this.session.state.agent;
    return agent.waiting || agent.connected || startsClaudeCode(agent);
  }

  private async send(only?: string[]): Promise<void> {
    const pending = this.session.state.edits.some((edit) => edit.status === 'pending');
    if (!pending && !this.session.active) return;
    const handed = await this.session.send(only);
    if (!only) this.held.clear();
    // What went straight into the code needs nobody. The rest does.
    if (handed > 0 && !this.agentThere()) {
      this.tab = 'agent';
      this.panelOpen = true;
    }
    this.render();
  }

  /** In live mode, sends what the person just changed, a moment after they are done with it. */
  private autoSend(): void {
    if (!this.live || this.liveTimer) return;
    const waiting = (): string[] => this.changes().filter((edit) => edit.status === 'pending' && !this.held.has(edit.id)).map((edit) => edit.id);
    if (!waiting().length) return;
    this.liveTimer = window.setTimeout(() => {
      this.liveTimer = 0;
      // Not in the middle of typing: the next change on the page asks again.
      if (!this.live || this.session.active || this.pop?.kind === 'note' || this.pop?.kind === 'wordings') return;
      const ids = waiting();
      if (ids.length) void this.send(ids);
    }, 700);
  }

  /** What the editor says about one of its buttons, named by its `data-explain`. */
  private explain(name: string): Node | null {
    if (name === 'clip') {
      return h(
        'div',
        null,
        h('strong', null, 'Record a clip'),
        h('p', null, `Show the agent what happens: use the page for up to ${CLIP_SECONDS} seconds. The agent gets a few still pictures of it, and for a note on an element, how that element moved, in numbers. You see the pictures before they are sent.`),
      );
    }
    if (name !== 'live') return null;
    const mode = (on: boolean, text: string): HTMLElement => h('div', { class: `mode ${this.live === on ? 'now' : ''}` }, h('b', null, on ? 'On' : 'Off'), h('span', null, text));
    return h(
      'div',
      null,
      h('strong', null, this.live ? 'Live is on' : 'Live is off'),
      mode(true, 'Each change is sent a moment after you make it.'),
      mode(false, 'Changes wait in the list until you press Send. Nothing touches the code before that.'),
      h(
        'p',
        null,
        this.session.state.writes === false
          ? 'Once sent, every change goes to the agent: this dev server writes nothing itself.'
          : 'Once sent, a plain change of words is written into the code by the dev server itself. Anything else goes to the agent.',
      ),
    );
  }

  private setLive(on: boolean): void {
    this.live = on;
    remember('lastword:live', on ? '1' : '0');
    this.held.clear();
    this.render();
  }

  /** Writes to the agent about the page as a whole. */
  private sendMessage(): void {
    const text = this.message.value.trim();
    if (this.messageClip.waitsForWords(text) || !text) return;
    this.message.value = '';
    this.fitMessage();
    // The answer is worth watching come in.
    this.tab = 'agent';
    this.panelOpen = true;
    const id = this.session.setNote(null, text, undefined, undefined, undefined, this.messageClip.change());
    this.messageClip.clear();
    void this.session.send([id]).then(() => this.render());
    this.render();
  }

  /**
   * Lets the box for writing to the agent grow with what is written, from two lines to about eight, and shows
   * whether there is something to send. While there is, its own button is the filled one, not the one that sends the changes.
   */
  private fitMessage(): void {
    grow(this.message, 52, 170);
    const written = !!this.message.value.trim();
    this.plane.classList.toggle('ready', written);
    this.dock.classList.toggle('writing', written);
  }

  /**
   * What a box that records a clip needs of the editor. While the person records, the page is theirs as it is
   * without the editor: everything of the editor's goes, as when it is hidden, but the control that stops the
   * recording, and no mode is on. The box is put aside unsaved; `back` brings it back when the recording ends.
   */
  private clipHost(back: () => void): ClipHost {
    return {
      leave: () => {
        this.modeBeforeClip = this.mode;
        this.putAway();
        // Not remembered: a page loaded meanwhile shows the editor as the person left it.
        this.open = false;
        // The control that stops it takes the round button's place.
        this.stepAside();
        this.render();
      },
      back: () => {
        this.open = true;
        this.setMode(this.modeBeforeClip);
        back();
        this.render();
      },
      show: (image, file) => this.pictures.show(image, file),
    };
  }

  /** The strip of a clip that went with a note, on the note's card. */
  private clipOn(clip: Clip | undefined, earlier = false): HTMLElement | null {
    if (!clip) return null;
    const shown = keptStrip(
      clip,
      (image, file) => this.pictures.show(image, file),
      (film) => void this.watch(film),
    );
    if (earlier) shown.classList.add('was');
    return shown;
  }

  /**
   * Opens a film in a tab of its own, at an address the hub makes for it alone, never at one that holds the
   * token. The tab is opened once the hub has answered: a browser lets a page open one for a few seconds after
   * the click. It gets no hold on this page, and is not told where it was opened from.
   */
  private async watch(film: string): Promise<void> {
    try {
      window.open(await this.api.watchFilm(film), '_blank', 'noopener,noreferrer');
    } catch {
      this.toast('Could not open the recording. Is the dev server still running?');
    }
  }

  private openInEditor(target: Text | Element | Edit): void {
    const place = this.session.placeOf(target);
    if (place) void this.session.open(place);
    else this.toast('The page does not know where this is written.');
  }

  private editAgain(edit: Edit): void {
    const anchor = this.session.anchors(edit)[0];
    if (!anchor) return;
    this.closePopover();
    if (edit.kind === 'note') {
      const element = anchor instanceof Text ? anchor.parentElement : anchor;
      if (element) this.openNote(element, edit);
      return;
    }
    if (this.mode !== 'edit') this.setMode('edit');
    if (anchor instanceof Text) {
      const block = blockFor(anchor);
      if (block) void this.activate({ block, node: anchor });
    } else {
      void this.activate({ block: cloneOf(anchor) ?? anchor, node: null });
    }
  }

  // ---- Popovers ----

  private openPopover(pop: Pop, extra: string, ...content: Child[]): void {
    this.closePopover();
    this.pop = pop;
    this.popover.className = `surface ${extra}`;
    this.popover.replaceChildren(...solid(content));
    // A picture of a clip that did not come when it was last shown is asked for again.
    this.pictures.again();
    this.loop();
  }

  private closePopover(): void {
    const pop = this.pop;
    if (!pop) return;
    this.pop = null;
    // A card that goes while its button is held takes what it showed with it. Whoever closed it draws next.
    this.peek.end(false);
    this.popover.replaceChildren();
    this.popPin.show(false);
    if (pop.kind === 'items') this.revealed.clear();
    pop.close?.();
  }

  /** Whether a marker's popover is open. */
  private showsItems(key: Element): boolean {
    return this.pop?.kind === 'items' && this.pop.element === key;
  }

  /**
   * A page loaded again while it tried a version, as a swap of the code may cause, goes on with the trial: the card
   * that was open on it opens again on its element, once. One the person had closed stays closed, and the version in
   * the code. Hidden, the editor shows no version, and the version comes out. Put away for a recording, it is not
   * hidden: the version stays in to be recorded, and the card opens again after.
   */
  private resumeTrial(): void {
    const tried = this.session.state.edits.filter((one) => this.session.triesHere(one));
    if (!tried.length || this.recorder.on) return;
    if (!this.open) return this.session.endTrials();
    const edit = tried.find((one) => one.id === this.trialCard);
    if (!edit || this.pop || this.resumed.has(edit.id)) return;
    const marker = [...this.markers.values()].find((item) => item.ids.includes(edit.id));
    if (!marker) return;
    this.openItems(marker.ids, marker.key, () => markedRect(marker));
  }

  /** Says which note's card is open on the version this tab tries, or, with '', that none is. */
  private markTrialCard(id: string): void {
    this.trialCard = id;
    remember(TRIAL_CARD, id, true);
  }

  /**
   * Whether the card that is open is that of a note whose version this page tries in the code: the page is there to
   * be used meanwhile. The card of another note is not, though a version is tried with its own card closed.
   */
  private trying(): boolean {
    if (this.pop?.kind !== 'items') return false;
    return (this.pop.ids ?? []).some((id) => {
      const edit = this.session.edit(id);
      return !!edit && this.session.triesHere(edit);
    });
  }

  /**
   * Shows everything changed or noted on one element next to it, or above the
   * agent's card when it is not on the page right now.
   */
  private openItems(ids: string[], element: Element | null, rect: () => DOMRect | null): void {
    /** The place to answer each note, kept from one drawing of the card to the next: what is typed there stays. */
    const answers = new Map<string, HTMLElement>();
    const answerTo = (id: string): HTMLElement => {
      const kept = answers.get(id);
      if (kept) return kept;
      const field = h('textarea', { rows: 1, 'aria-label': 'Answer to the agent' });
      field.value = this.drafts.get(id) ?? '';
      // A clip recorded for the answer comes back with the note's card when the recording ends.
      const recorded =
        this.answerClips.get(id) ??
        new ClipSlot(
          this.recorder,
          this.clipHost(() => {
            const edit = this.session.edit(id);
            // Going to another page would load it, and what was recorded is kept in this one only.
            if (edit?.page === this.session.page) this.reveal(edit);
            else if (edit) this.toast(`What you recorded waits in the answer to the note on ${edit.page}.`);
          }),
          undefined,
          () => {
            const edit = this.session.edit(id);
            const [element] = edit ? this.session.anchors(edit) : [];
            return element instanceof Element ? element : null;
          },
        );
      this.answerClips.set(id, recorded);
      const go = (): void => {
        const text = field.value.trim();
        const edit = this.session.edit(id);
        if (!edit || !answered(edit) || recorded.waitsForWords(text) || !text) return;
        field.value = '';
        this.drafts.delete(id);
        fit();
        void this.session.follow(id, text, recorded.change() ?? undefined);
        recorded.clear();
        this.render();
      };
      const plane = sendButton(go);
      const fit = (): void => {
        grow(field, 30, 110);
        plane.classList.toggle('ready', !!field.value.trim());
      };
      field.addEventListener('input', () => {
        if (field.value) this.drafts.set(id, field.value);
        else this.drafts.delete(id);
        fit();
      });
      onEnter(field, go);
      const box = h('div', { class: 'answering' }, recorded.el, h('div', { class: 'answer' }, field, recorded.control(), plane));
      answers.set(id, box);
      // The box grows as a clip is recorded into it, as that clip's pictures come, and as what is typed takes more
      // lines. Each time, the card is scrolled so that the box and the buttons under it are in view, wherever the list
      // was: a card that already holds a clip of the note is taller than it shows. How tall it was first is no reason.
      let tall = 0;
      new ResizeObserver(() => {
        const height = box.offsetHeight;
        const grew = tall > 0 && height > tall;
        if (height) tall = height;
        if (grew) showAnswer(box);
      }).observe(box);
      // Measured once it is on the page.
      requestAnimationFrame(fit);
      return box;
    };

    /** The note on the card whose versions are being made or compared, if there is one. */
    const round = (): Edit | undefined => ids.map((id) => this.session.edit(id)).find((edit): edit is Edit => !!edit && comparing(edit));

    const build = (): Child[] | null => {
      const edits = ids.map((id) => this.session.edit(id)).filter((edit): edit is Edit => !!edit);
      if (!edits.length) return null;
      const agent = this.session.state.agent;
      const items = h('div', { class: 'items' });
      for (const edit of edits) items.append(this.itemOf(edit, agent, answers));

      const nodes: Child[] = [items];
      // A card of versions is kept short, to find room beside what is compared: its way to the code is in its head.
      const placed = edits.some(comparing) ? undefined : edits.find((edit) => this.session.placeOf(edit));
      const foot = h('div', { class: 'foot' });
      if (!element) foot.append(h('span', { class: 'grow', style: 'color:var(--muted);font-size:12px;align-self:center' }, 'Not on the page right now.'));
      const wordingNow = (): Wording | undefined => (element ? this.markers.get(element)?.wordings[0] : undefined);
      if (wordingNow()) {
        foot.append(
          button(
            'Other wordings',
            () => {
              const wording = wordingNow();
              if (wording) this.openWordings(wording.node, wording.request);
            },
            'quiet',
            [glyph('layers')],
          ),
        );
      }
      if (placed) foot.append(button('Open in editor', () => this.openInEditor(placed), 'quiet', [glyph('code')]));
      if (foot.childNodes.length) nodes.push(foot);
      return nodes;
    };

    /** What the card shows now, as markup: it is drawn again only when that has changed. */
    let shown: string | null = null;
    /** Watches what the list of the card holds, from one drawing to the next (`keepEnd`). */
    let growth: ResizeObserver | null = null;
    /**
     * A list that is read at its end stays there as what it holds grows after it was drawn: the pictures of a clip
     * come a moment later, and push the box to answer in and its buttons down, out of sight.
     */
    const keepEnd = (list: HTMLElement): void => {
      growth?.disconnect();
      // A scroll is judged by how tall the list was when it was last looked at: the browser tells of one a frame
      // later, and what the list holds may have grown again in that frame, which would make the end look left.
      let height = list.scrollHeight;
      let atEnd = height - list.scrollTop - list.clientHeight < 8;
      list.addEventListener('scroll', () => (atEnd = height - list.scrollTop - list.clientHeight < 8), { passive: true });
      growth = new ResizeObserver(() => {
        if (atEnd && list.isConnected) list.scrollTop = list.scrollHeight;
        height = list.scrollHeight;
      });
      for (const item of list.children) growth.observe(item);
    };
    const draw = (nodes: Child[]): void => {
      const parts = solid(nodes);
      const markup = parts.map((part) => (part instanceof Element ? part.outerHTML : String(part))).join('');
      // Nothing new to show: a box that is being typed in, and a button that is held, are left alone.
      if (markup === shown) return;
      const first = shown === null;
      shown = markup;
      const list = this.popover.querySelector('.items');
      const top = list?.scrollTop ?? 0;
      const atEnd = !!list && list.scrollHeight - list.scrollTop - list.clientHeight < 8;
      const typing = this.popPin.root.activeElement;
      this.popover.replaceChildren(...parts);
      for (const slot of this.popover.querySelectorAll<HTMLElement>('[data-answer]')) {
        const box = answerTo(slot.dataset.answer ?? '');
        box.querySelector('textarea')!.placeholder = slot.dataset.asks ?? '';
        slot.replaceWith(box);
      }
      // Taken out and put back, a box loses the keyboard.
      if (typing instanceof HTMLTextAreaElement && typing.isConnected) typing.focus({ preventScroll: true });
      const next = this.popover.querySelector<HTMLElement>('.items');
      if (!next) return;
      // A conversation is read from its end, and stays there while it grows. A box to answer in that was just made
      // takes its height a frame later, once it is measured, and pushes the end down: the card goes to the end again then.
      const toEnd = (first && ids.length === 1) || atEnd;
      next.scrollTop = toEnd ? next.scrollHeight : top;
      if (toEnd) requestAnimationFrame(() => (next.scrollTop = next.scrollHeight));
      keepEnd(next);
    };

    // A picture of a version that did not come when the card was last open is asked for again.
    for (const id of ids) this.session.lookAgain(id);
    if (!ids.some((id) => this.session.edit(id))) return;
    // The card this one takes the place of goes first, and what it showed with it.
    this.closePopover();
    // A version this tab tries is the one on show when its card opens, its tab marked as in the code.
    const tried = round();
    if (tried?.versions?.live && this.session.triesHere(tried)) {
      this.resumed.add(tried.id);
      this.markTrialCard(tried.id);
      if (this.flip.of(tried.id) !== tried.versions.live) this.flip.show(tried, tried.versions.live);
    }
    const first = build();
    if (!first) return;
    this.openPopover(
      {
        kind: 'items',
        element,
        ids,
        rect,
        update: () => {
          this.flip.update();
          const next = build();
          if (next) draw(next);
          else this.closePopover();
        },
        key: (event) => this.flipKey(round(), event),
        compared: (box) => {
          const edit = round();
          return edit ? this.flip.room(edit, box) : null;
        },
        close: () => {
          this.session.tryOn(null);
          this.flip.clear();
          this.peek.showBefore(null);
          // A version being tried outlives its card: closed, by the person or by anything else, the card leaves it in the
          // code, and the note's marker says so. Gone with its element, or put away for a recording, the card comes back
          // on it after; closed otherwise, it opens again only when the person opens it.
          for (const id of ids) {
            const edit = this.session.edit(id);
            if (!edit || !this.session.triesHere(edit)) continue;
            if (this.redrawn || this.recorder.on) this.resumed.delete(id);
            else if (this.trialCard === id) this.markTrialCard('');
          }
          // An answer that was begun is kept for as long as its note is, and what was recorded for it too.
          for (const id of new Set([...this.drafts.keys(), ...this.answerClips.keys()])) {
            if (this.session.edit(id)) continue;
            this.drafts.delete(id);
            this.answerClips.get(id)?.clear();
            this.answerClips.delete(id);
          }
        },
      },
      'popover',
    );
    draw(first);
  }

  /**
   * The entry of one change on the card of its element: what it is and how it stands, what was said about it,
   * and what can be done about it now. `answers` are the card's boxes for answering a note.
   */
  private itemOf(edit: Edit, agent: HubState['agent'], answers: Map<string, HTMLElement>): HTMLElement {
    const item = h(
      'div',
      { class: 'item', 'data-tone': edit.status },
      h(
        'div',
        { class: 'head' },
        inHand(edit) ? h('span', { class: 'spinner' }) : glyph(edit.kind === 'note' ? 'note' : 'pencil'),
        edit.kind === 'note' ? 'Note' : 'Text',
        h('span', { class: 'state' }, `· ${statusLine(edit, agent)}`),
      ),
    );
    const turnedDown = (): HTMLElement => h('div', { class: 'turn' }, 'You rejected the change.');
    if (edit.kind === 'note') {
      if (edit.quote) item.append(h('div', { class: 'quote' }, `“${clip(edit.quote, 160)}”`));
      // A note is a conversation: what was said before, oldest first, then what is asked now.
      // What the person recorded of the page goes with what they said then.
      for (const turn of edit.thread ?? []) {
        if (turn.by !== 'person') item.append(h('div', { class: 'reply was' }, h('span', { class: 'cap' }, turn.by === 'lastword' ? 'Last Word' : 'Agent'), turn.text));
        else item.append(...solid([turn.undo ? turnedDown() : h('div', { class: 'compare was' }, turn.text), this.clipOn(turn.clip, true)]));
      }
      item.append(...solid([edit.undo ? turnedDown() : h('div', { class: 'compare' }, edit.note ?? ''), this.clipOn(edit.clip)]));
    } else {
      const wordings = wordDiff(normalize(edit.before), normalize(edit.after));
      item.append(
        h('div', { class: 'compare' }, h('span', { class: 'cap' }, 'Before'), ...marked(wordings.before, 'del')),
        h('div', { class: 'compare' }, h('span', { class: 'cap' }, 'After'), ...marked(wordings.after, 'ins')),
      );
    }

    const failed = edit.status === 'failed' || edit.status === 'mismatch';
    // Versions are shown each on its own tab, not by what the agent said of them all.
    const round = inRound(edit) ? edit : null;
    if (comparing(edit) && this.session.placeOf(edit)) {
      const code = titled(button('', () => this.openInEditor(edit), 'quiet', [glyph('code')]), 'Open in editor');
      code.setAttribute('aria-label', 'Open in editor');
      item.firstElementChild?.append(code);
    }
    // A note that Last Word put back itself, or whose agent was stopped, was answered by Last Word, not by the agent.
    const by = edit.kind === 'note' && (edit.direct || edit.stopped) ? 'Last Word' : 'Agent';
    if (edit.result && !failed && !round) item.append(h('div', { class: 'reply' }, h('span', { class: 'cap' }, by), edit.result));
    if (round && edit.status !== 'pending') {
      item.append(
        versionsPart(round, this.flip.of(edit.id), (number, held) => {
          this.flipTo(edit.id, number);
          if (held && this.covers()) this.makeWay('mouse');
        }),
      );
      // Each picture is made ready now, so that flipping to it shows it at once.
      for (const number of pictured(round)) {
        const look = this.session.versionLook(round, number);
        if (look) this.peek.ready(look);
      }
    }
    const meta = h('div', { class: 'meta' });
    if (round?.status === 'pending') meta.append(h('span', null, `Asks for ${round.versions.count} versions to compare.`));
    if (round?.status === 'landed') {
      const left = round.versions.list.flatMap((version, index) =>
        version.seen === 'same' ? [`Version ${index + 1} looked as before, so it is not offered.`] : version.seen === 'unseen' ? [`Version ${index + 1} has no picture.`] : [],
      );
      if (round.versions.stopped || left.length) meta.append(h('span', null, [round.versions.stopped, ...left].filter(Boolean).join(' ')));
      const why = triesWhy(round) ?? tryWhy(round);
      if (why) meta.append(h('span', { class: 'why' }, why));
    }
    if (round?.versions.live && round.status === 'landed') {
      // Two tabs that try versions of one note share one code: the one that pressed last holds it, and the other says so.
      const elsewhere = round.versions.liveIn && round.versions.liveIn !== this.session.tab;
      meta.append(
        h(
          'span',
          { class: 'live' },
          elsewhere
            ? `Version ${round.versions.live} is in your code now: another tab tries it. Try it here puts the one you look at in instead.`
            : `Version ${round.versions.live} is in your code now: use the page to try it. Closing this card leaves it in; flipping to another, keeping the original, hiding the editor or leaving the page takes it out.`,
        ),
      );
    }
    if (round?.versions.refused && round.status === 'failed' && round.versions.live) {
      meta.append(
        h(
          'span',
          { class: 'why' },
          `Last Word left it in: ${plainBack(round.versions.refused)}. Put the code back has the agent take it out; Use this one keeps the code as it is now.`,
        ),
      );
    }
    const places = this.session.places(edit);
    if (places > 1) meta.append(h('span', { class: 'warn' }, `Changes ${places} places on this page. They share one source.`));
    // Why the dev server left a retyped text to the agent, once it has. Before that, where the words are written.
    const why = agentWhy(edit);
    if (why) meta.append(h('span', { class: 'why' }, why));
    else if (edit.resolution?.kind === 'ambiguous') {
      meta.append(h('span', null, `These words are written in ${edit.resolution.candidates.length} places. The agent picks the one this page uses.`));
    }
    // A version left in the code is said in the head and in the line that says why: the result would say it a third time.
    const stuck = !!round?.versions.live && !!round.versions.refused;
    if (edit.result && failed && !stuck) meta.append(h('span', { class: 'error' }, edit.result));
    if (edit.reverts) meta.append(h('span', null, 'This puts the earlier text back.'));

    const actions = h('div', { class: 'actions' });
    const discard = button('Discard', () => this.session.discard(edit.id), 'danger');
    const reload = (): HTMLButtonElement => button('Reload the page', () => location.reload());
    /** How it was, shown while a button is held. Looked up at the press: the card may have been drawn a while ago. */
    let peek: HTMLButtonElement | null = null;
    if (edit.kind === 'text' && !failed && this.session.canPeek(edit)) {
      // The old words go back into the page's own text for the moment, wherever it shows the new ones.
      peek = this.peek.holdToSee(() => {
        const now = this.session.edit(edit.id);
        return now && this.session.showWas(now) ? () => this.session.showWas(null) : null;
      });
    }
    if (round && edit.status !== 'pending') {
      this.decideVersions(round, actions, discard);
    } else if (edit.status === 'pending') {
      actions.append(
        discard,
        h('span', { class: 'grow' }),
        button(edit.kind === 'note' ? 'Reword' : 'Edit', () => this.editAgain(edit)),
        button('Send', () => void this.send([edit.id]), 'primary'),
      );
    } else if (edit.status === 'sent' || edit.status === 'working') {
      actions.append(
        button('Take back', () => {
          // An answer that is taken back is not lost: it is in the box again, to send or to change.
          if (edit.thread?.length && !edit.undo && edit.note) this.drafts.set(edit.id, edit.note);
          answers.delete(edit.id);
          this.held.add(edit.id);
          void this.session.recall(edit.id);
        }),
      );
    } else if (answered(edit) && (edit.status === 'landed' || edit.thread?.length)) {
      // What an agent made of a note is the person's to judge: go on, accept it, or have it put back.
      const was = this.session.before(edit);
      const putBack = edit.status === 'landed' && !!edit.undo;
      if (putBack) {
        if (was?.state === 'changed') {
          meta.append(h('span', null, 'This still looks different from before the note. The page may not have the old code yet.'));
          actions.append(reload());
        }
      } else if (was?.state === 'changed') {
        // The picture is made ready now, to show at once at the press.
        this.peek.ready(was.look);
        // The page may have put another element in its place since the card was drawn.
        peek = this.peek.holdToSee(() => {
          const now = this.session.edit(edit.id);
          const picture = now ? this.session.pictureOf(now) : null;
          if (!picture || !this.peek.showBefore(picture)) return null;
          return () => this.peek.showBefore(null);
        });
      } else if ((was?.state === 'same' || was?.state === 'moved') && edit.status === 'landed') {
        // A change of how the element moves does not show at rest, so loading the page again would show nothing new.
        if (was.state === 'moved' || aboutMovement(edit)) meta.append(h('span', null, 'This looks the same at rest. What changed may be in how it moves.'));
        else {
          meta.append(h('span', null, 'This looks the same as when the note was sent. The page may not have the new code yet.'));
          actions.append(reload());
        }
      }
      actions.append(h('span', { class: 'grow' }));
      if (putBack) {
        actions.append(titled(button('Clear', () => this.session.dismiss([edit.id])), 'Take the note off the page'));
      } else {
        if (!edit.undo) {
          actions.append(
            titled(
              button('Reject', () => void this.session.reject(edit.id), 'danger', [glyph('undo')]),
              'Put the code back as it was before this note',
            ),
          );
        }
        const keep = edit.undo ? 'Leave the code as it is now. The note is done and goes' : 'Keep the change. The note is done and goes';
        actions.append(titled(button('Resolve', () => this.session.dismiss([edit.id]), failed ? '' : 'primary'), keep));
        if (failed) actions.append(button('Send again', () => void this.session.retry(edit.id), 'primary'));
      }
    } else if (edit.status === 'landed') {
      actions.append(
        h('span', { class: 'grow' }),
        titled(button('Clear', () => this.session.dismiss([edit.id])), 'Take it off the list. The code keeps the change'),
      );
      if (edit.kind !== 'note') {
        actions.append(titled(button('Revert', () => void this.session.revert(edit.id), '', [glyph('undo')]), 'Put the earlier text back in the code'));
      }
    } else if (edit.direct && edit.status === 'mismatch') {
      // The code holds the new text at the place that looked right. Either it goes back, or the agent looks further.
      actions.append(
        button('Put it back', () => void this.session.revert(edit.id), '', [glyph('undo')]),
        h('span', { class: 'grow' }),
        button('Ask the agent', () => void this.session.retry(edit.id), 'primary'),
      );
    } else if (failed) {
      actions.append(discard, h('span', { class: 'grow' }), button('Send again', () => void this.session.retry(edit.id), 'primary'));
    }
    if (peek) item.append(h('div', { class: 'peek' }, peek));
    if (meta.childNodes.length) item.append(meta);
    // Where the person goes on: "even lighter". The box itself is put in once the card is drawn.
    // Versions are answered by choosing one or the original: there is no second round of them.
    if (answered(edit) && !round) {
      const asks = edit.status === 'failed' ? 'Answer the agent…' : edit.undo ? 'Ask for it another way…' : 'Not there yet? Say what to change…';
      item.append(h('div', { class: 'slot', 'data-answer': edit.id, 'data-asks': asks }));
    }
    if (actions.childNodes.length) item.append(actions);
    return item;
  }

  /**
   * What can be done about a note's versions: stop them while they are made; once they are ready, use the one on
   * show, or keep the original, which ends the note with nothing changed. A round that came to nothing is sent again,
   * and one that left a version in the code has it put back first.
   */
  private decideVersions(edit: Edit & { versions: NonNullable<Edit['versions']> }, actions: HTMLElement, discard: HTMLButtonElement): void {
    const grow = h('span', { class: 'grow' });
    if (edit.status === 'sent' || edit.status === 'working') {
      actions.append(grow, titled(button('Stop', () => void this.session.stopVersions(edit.id), '', [glyph('stop')]), 'No more are built. What was pictured is kept, and the code is put back'));
    } else if (edit.status === 'landed') {
      const on = this.flip.of(edit.id);
      const kept = !!on && !!edit.versions.list[on - 1]?.kept;
      const use = titled(
        button(
          'Use this one',
          () => {
            const now = this.flip.of(edit.id);
            this.flip.clear();
            if (now) void this.session.useVersion(edit.id, now);
          },
          'primary',
        ),
        kept ? 'Keep this version in the code, as it is. You can still reject it then' : 'The agent builds this version again, for good. You can still reject it then',
      );
      use.disabled = !on;
      actions.append(
        titled(
          button('Keep the original', () => {
            this.flip.clear();
            void this.session.keepOriginal(edit.id);
          }),
          'The code stays as it was before the note. The note is done and goes',
        ),
        grow,
      );
      // A version is tried in the code itself, where the page can be used: hovered, clicked and resized.
      if (tryable(edit, on) && edit.versions.live !== on) {
        actions.append(
          titled(
            button(
              'Try it',
              () => {
                const now = this.flip.of(edit.id);
                if (!now) return;
                // The page hears the pointer and the keys again while the person tries it.
                this.setMode('off');
                this.resumed.add(edit.id);
                this.markTrialCard(edit.id);
                void this.session.tryVersion(edit.id, now);
              },
              '',
              [glyph('play')],
            ),
            'Put this version in the code for now, to use it on the page',
          ),
        );
      }
      actions.append(use);
    } else if (edit.versions.dirty) {
      // A version the hub could not take out may still be kept: it is what the code holds.
      if (edit.versions.live) {
        actions.append(
          titled(
            button('Use this one', () => {
              this.flip.clear();
              void this.session.useVersion(edit.id, edit.versions.live!);
            }),
            `Keep version ${edit.versions.live} in the code as it is now`,
          ),
        );
      }
      actions.append(grow, button('Put the code back', () => void this.session.retry(edit.id), 'primary', [glyph('undo')]));
    } else {
      actions.append(discard, grow, button('Send again', () => void this.session.retry(edit.id), 'primary'));
    }
  }

  /** Puts a version of a note on show over its element, 0 the original, and marks it on the card. */
  private flipTo(id: string, number: number): void {
    const edit = this.session.edit(id);
    if (edit) {
      // The version in the code comes out as soon as another is looked at: only one is tried at a time. So does the line
      // that says why the one looked at was not put in.
      const leaves = this.flip.of(id) !== number;
      if ((this.session.triesHere(edit) && edit.versions?.live !== number) || (leaves && tryWhy(edit))) void this.session.tryVersion(id, 0);
      this.session.lookAgain(id, number);
      this.flip.show(edit, number);
    }
    this.pop?.update?.();
  }

  /**
   * The arrow keys flip through the versions of the note on the card, while the person looks at the page: one press,
   * one version. Where the card has to lie over what is compared, it makes way for the page while the key is held.
   */
  private flipKey(edit: Edit | undefined, event: KeyboardEvent): boolean {
    const by = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!by || !edit || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false;
    // At either end, and while the card makes way, the key is still taken: the page would scroll sideways under the picture.
    if (event.repeat || this.peek.held) return true;
    const next = this.flip.next(edit, by);
    if (next !== undefined) this.flipTo(edit.id, next);
    if (this.covers()) this.makeWay(event.key);
    return true;
  }

  /** Whether the card of a note's versions lies over what they are, as it must where the window has no room around it. */
  private covers(): boolean {
    const element = this.pop?.element?.isConnected ? this.pop.element.getBoundingClientRect() : null;
    const keep = element && this.pop?.compared?.(element);
    return !!keep && !apart(this.popover.getBoundingClientRect(), keep);
  }

  /** The card of a note's versions steps back but for its tabs, for as long as `by`, the mouse or a key, is held. */
  private makeWay(by: string): void {
    const tabs = this.popover.querySelector<HTMLElement>('.versions .tabs');
    if (tabs) this.peek.hold(tabs, by);
  }

  /**
   * Writes a note for the agent, pinned to an element. `quote` holds the words the person had selected.
   * `resumed` is the box as it was when the person began to record a clip for it: its words, the clip, and how many
   * versions it asked for.
   */
  private openNote(block: HTMLElement, existing?: Edit, quote?: string, resumed?: { text: string; recorded: ClipSlot; versions: number | undefined }): void {
    const input = h('textarea', { placeholder: 'What should change here?', rows: 2, 'aria-label': 'Note for the agent' });
    input.value = resumed?.text ?? existing?.note ?? '';
    const fit = (): void => grow(input, 60, 180);
    input.addEventListener('input', fit);
    const ask = askVersions(resumed ? resumed.versions : existing?.versions?.count);
    // After a recording the box comes back as it was, and with what was recorded.
    const host = this.clipHost(() => this.openNote(block, existing, quote, { text: input.value, recorded, versions: ask.count() }));
    const recorded = resumed?.recorded ?? new ClipSlot(this.recorder, host, existing?.clip, () => (block.isConnected ? block : null));
    recorded.host = host;
    let done = false;
    const save = (sendNow: boolean, leaving = false): void => {
      if (done) return;
      const note = input.value.trim();
      // A box that is left with a clip and no words goes, like an empty note.
      if (!leaving && recorded.waitsForWords(note)) return;
      done = true;
      const clip = recorded.change();
      this.closePopover();
      if (!note || (existing && note === existing.note && clip === undefined && ask.count() === existing.versions?.count)) {
        this.render();
        return;
      }
      const id = this.session.setNote(block, note, existing?.id, quote, ask.count(), clip);
      this.selected = null;
      if (sendNow) void this.send([id]);
      this.render();
    };
    onEnter(input, (event) => save(this.live || event.metaKey || event.ctrlKey));
    const said = existing?.quote ?? quote;
    // With Live on, a note that is written is sent: there is nothing to keep it for, and one way on.
    const ways = this.live
      ? [h('button', { class: 'btn primary', type: 'button', onclick: () => save(true) }, glyph('send'), 'Send', h('kbd', null, '↵'))]
      : [
          h('button', { class: 'btn quiet', type: 'button', onclick: () => save(true) }, 'Send now', h('kbd', null, `${MOD}↵`)),
          h('button', { class: 'btn primary', type: 'button', onclick: () => save(false) }, existing ? 'Save' : 'Add note', h('kbd', null, '↵')),
        ];
    this.openPopover(
      {
        kind: 'note',
        element: block,
        // What was recorded is not lost when the element went meanwhile: the box waits over the agent's card.
        rect: () => (block.isConnected ? rectOf(block) : resumed ? this.dock.getBoundingClientRect() : null),
        wide: fillsLine(block),
        // A note that was written is kept when the person clicks on.
        leave: () => save(false, true),
        // What was recorded goes with the box, unless the box was put aside for a recording.
        close: () => this.recorder.on || recorded.clear(),
      },
      'sheet note',
      h(
        'div',
        { class: 'card' },
        said ? h('div', { class: 'quote' }, `“${clip(said, 160)}”`) : null,
        input,
        ask.element,
        recorded.el,
        h(
          'div',
          { class: 'under' },
          button('Cancel', () => {
            done = true;
            this.closePopover();
            this.render();
          }, 'quiet'),
          recorded.control(),
          h('span', { class: 'grow' }),
          ...ways,
        ),
      ),
    );
    fit();
    this.place();
    input.focus({ preventScroll: true });
  }

  /**
   * Other ways to say a text, tried on in the text itself. They are kept until one is used
   * or the person says no to all of them: closing the card only puts them aside.
   */
  private openWordings(node: Text, kept?: VariationRequest): void {
    const parent = node.parentElement;
    if (!parent) return;
    const original = node.data;
    // A text that is all there is in its block is shown as that block, like the card it was asked from.
    const whole = fillsLine(parent) && textNodesIn(parent).length === 1;
    let count = kept ? wordingsToAsk(kept.count) : this.wordingCount;
    let requestId: string | null = kept?.id ?? null;
    /** 0 is the text as it was; 1 and up are the agent's. */
    let index = 0;
    let shownFor: string | null = null;

    const where = h('span', { class: 'where' });
    const state = h('span', { class: 'state' });
    const previous = tool('Previous (←)', [glyph('left')], () => move(-1));
    const next = tool('Next (→)', [glyph('right')], () => move(1));
    const useIt = tool('Use this wording (↵)', ['Use this', h('kbd', null, '↵')], () => use(), 'primary');
    const row = h('div', { class: 'row1' });
    // The buttons that step through the wordings are put in the row once, not again on every render:
    // a button taken out of the page, if only for a moment, loses the keyboard.
    const stepping = [previous, where, next, h('span', { class: 'grow' }), useIt];
    const input = h('input', { class: 'field', type: 'text', placeholder: 'Shorter, warmer, more direct…', 'aria-label': 'What the other wordings should be like' });
    const again = h('div', { class: 'do' });

    const request = (): VariationRequest | undefined => (requestId ? this.session.state.variations.find((item) => item.id === requestId) : undefined);
    const options = (): string[] => {
      const found = request();
      return found?.status === 'done' ? found.options : [];
    };
    const show = (): void => {
      const found = request();
      const agent = this.session.state.agent;
      const list = options();
      if (list.length) {
        if (shownFor !== requestId) {
          shownFor = requestId;
          index = 1;
        }
        if (index > list.length) index = list.length;
        if (node.isConnected) this.session.tryOn(node, index === 0 ? original : list[index - 1]);
        where.textContent = index === 0 ? 'Original' : `${index} / ${list.length}`;
        useIt.disabled = index === 0;
        if (row.firstChild !== previous) row.replaceChildren(...stepping);
        return;
      }
      this.session.tryOn(null);
      const waiting = !found || found.status === 'waiting' || found.status === 'working';
      const taker = found?.status === 'working' || agent.waiting || startsClaudeCode(agent);
      state.className = `state ${waiting ? '' : 'error'}`;
      state.replaceChildren(
        ...solid([
          waiting && taker ? h('span', { class: 'spinner' }) : null,
          !waiting
            ? (found?.result ?? 'The agent came back with nothing.')
            : taker
              ? 'Writing other ways to say it…'
              : 'No agent is there to write them. The agent’s card says why.',
        ]),
      );
      row.replaceChildren(state);
    };
    const move = (by: number): void => {
      const total = options().length;
      if (!total) return;
      index = (index + by + total + 1) % (total + 1);
      show();
    };
    /** The wordings are done with: they are dropped, and so is their card. */
    const done = (): void => {
      if (requestId) this.session.cancelVariations(requestId);
      this.closePopover();
      this.render();
    };
    const use = (): void => {
      const list = options();
      const chosen = index > 0 ? list[index - 1] : undefined;
      if (chosen === undefined) return;
      if (node.isConnected) this.session.applySuggestion(node, chosen);
      // One was picked: the others are done with.
      done();
    };
    const ask = (): void => {
      if (requestId) this.session.cancelVariations(requestId);
      this.session.tryOn(null);
      requestId = randomId();
      const section = parent.closest('section, article, main, header, footer, form, dialog, nav') ?? parent.parentElement ?? parent;
      const asked: VariationRequest = {
        id: requestId,
        page: this.session.page,
        target: this.session.targetOf(parent),
        text: original,
        count,
        instruction: input.value.trim(),
        surroundings: normalize(section.textContent ?? '').slice(0, 1500),
        status: 'waiting',
        options: [],
        createdAt: Date.now(),
      };
      show();
      void this.session.requestVariations(asked).catch(() => this.toast(UNREACHABLE));
    };
    const setCount = (to: number): void => {
      count = wordingsToAsk(to);
      this.wordingCount = count;
      again.replaceChildren(h('button', { class: 'go', type: 'button', onclick: ask }, glyph('layers'), h('span', { class: 'label' }, 'Ask again')), counter(count, setCount));
    };
    setCount(count);
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      ask();
      input.blur();
    });
    // A button that was clicked would keep the keyboard, and Enter would press it again
    // where the person means "use this".
    const letGo = (event: Event): void => {
      if (!(event.target instanceof HTMLInputElement)) (this.popPin.root.activeElement as HTMLElement | null)?.blur();
    };
    row.addEventListener('click', letGo);
    again.addEventListener('click', letGo);

    this.openPopover(
      {
        kind: 'wordings',
        element: parent,
        rect: () => (node.isConnected ? rectOf(whole ? parent : node) : null),
        wide: whole,
        update: show,
        request: () => requestId,
        close: () => this.session.tryOn(null),
        key: (event) => {
          if (event.metaKey || event.ctrlKey || event.altKey) return false;
          if (event.key === 'ArrowLeft') move(-1);
          else if (event.key === 'ArrowRight') move(1);
          else if (event.key === 'Enter') use();
          else return false;
          return true;
        },
      },
      'sheet wordings',
      input,
      row,
      again,
      h('div', { class: 'rule' }),
      line('x', 'Keep the original', done),
      line('clock', 'Decide later', () => {
        this.closePopover();
        this.render();
      }, h('kbd', null, 'esc')),
    );
    if (kept) {
      input.value = kept.instruction;
      show();
    } else {
      ask();
    }
  }

  /** Opens the wordings that were asked for a text, from the list of everything that waits. */
  private revealWordings(request: VariationRequest): void {
    if (request.page !== this.session.page) {
      location.assign(request.page);
      return;
    }
    const node = this.session.textFor(request);
    if (!node) {
      // The text they were written for is gone from the page: there is nothing to put them in.
      this.session.cancelVariations(request.id);
      this.toast('That text is no longer on this page, so its other wordings were cleared.');
      this.render();
      return;
    }
    this.panelOpen = false;
    node.parentElement?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    this.openWordings(node, request);
    this.render();
  }

  // ---- Rendering ----

  private toast(message: string): void {
    this.toastBox.textContent = message;
    // It is shown in the middle of the bottom edge: over the agent's card, or its button, when they are there.
    const card = this.dockPlace.at() === 'middle' ? (this.open ? this.dock : this.launcher).getBoundingClientRect() : null;
    this.toastBox.style.bottom = card?.height ? `${Math.round(window.innerHeight - card.top + 8)}px` : '';
    this.toastBox.classList.add('on');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastBox.classList.remove('on'), 4200);
  }

  /** A number that stands for one object, to tell whether a part of the interface is still about the same thing. */
  private ident(object: object | null | undefined): number {
    if (!object) return 0;
    let id = this.idents.get(object);
    if (!id) this.idents.set(object, (id = ++this.identCount));
    return id;
  }

  /** Whether a part of the interface has to be drawn again: only when what it shows has changed. */
  private changed(part: string, ...shown: unknown[]): boolean {
    const sig = JSON.stringify(shown);
    if (this.sigs[part] === sig) return false;
    this.sigs[part] = sig;
    return true;
  }

  private render(): void {
    // A strip that is no longer drawn lets go of its pictures.
    this.pictures.changed();
    if (this.selected && !this.selected.isConnected) this.selected = null;
    if (this.focusText && !this.focusText.isConnected) this.focusText = null;
    if (this.pressed || this.peek.held) {
      this.stale = true;
    } else {
      this.renderLauncher();
      this.rail.render(this.mode, this.open);
      this.renderDock();
      this.renderSheet();
      this.renderMarkers();
      this.resumeTrial();
      this.pop?.update?.();
      // What was just drawn goes to its place at once, not a frame later where it stood before.
      this.place();
      this.tips.update();
    }
    this.autoSend();
    this.loop();
  }

  /**
   * Rendering replaces the buttons, and a button that is replaced while it is
   * held down never gets its click. So nothing is rebuilt between the press and
   * the release; whatever changed meanwhile is drawn right after.
   */
  private hold(): void {
    this.pressed = true;
    window.clearTimeout(this.pressTimer);
    // A release outside the window is never heard of.
    this.pressTimer = window.setTimeout(() => this.release(), 1500);
  }

  private release(): void {
    window.clearTimeout(this.pressTimer);
    if (!this.pressed) return;
    this.pressed = false;
    if (!this.stale) return;
    this.stale = false;
    this.render();
  }

  /** How the agent is, and fewer words for it, for where there is no room for the whole: a file by its name alone. */
  private agentStatus(): { state: 'off' | 'ready' | 'idle' | 'busy'; label: string; short?: string } {
    const { agent, activity, edits } = this.session.state;
    const own = agent.own;
    if (!this.session.online) return { state: 'off', label: 'Dev server unreachable', short: 'Offline' };
    if (own?.running) {
      const last = activity.findLast((line) => line.kind === 'step' || line.kind === 'start');
      const label = last?.text ?? 'Claude Code is working…';
      const short = label.replace(/\S*\/(\S+)/g, '$1');
      return { state: 'busy', label, ...(short !== label ? { short } : {}) };
    }
    if (edits.some((edit) => edit.status === 'working')) return { state: 'busy', label: 'Your agent is working…' };
    if (agent.waiting) return { state: 'ready', label: 'Your agent is listening' };
    if (own?.enabled && own.available) return { state: 'ready', label: 'Claude Code ready' };
    if (own?.enabled && own.available === undefined) return { state: 'idle', label: 'Looking for Claude Code…' };
    if (agent.connected) return { state: 'idle', label: 'Agent connected' };
    return { state: 'off', label: 'No agent' };
  }

  /**
   * Puts the button where the agent's card is, so that calling the editor does not move it across the window:
   * in the card's corner, or in the middle of the bottom edge. There it moves aside from whatever else floats
   * in that place, such as the button of another tool, so that neither covers the other: away from the corner,
   * and from the middle to the right. Such things come and go when they like: this is asked again every so
   * often while the button is all there is to see.
   */
  private stepAside(): void {
    if (this.open) return;
    // While the page is recorded, the control that stops it stands there instead, by the same rule.
    const placed = this.recorder.on ? this.recorder.el : this.launcher;
    const size = placed.offsetWidth || 34;
    const margin = 14;
    const spot = this.dockPlace.at();
    // In the right corner the button keeps to the right edge, elsewhere to the left one.
    const fromRight = spot === 'right';
    let at = spot === 'middle' ? Math.round((document.documentElement.clientWidth - size) / 2) : margin;
    // Another tool's button is looked for at the end nearer the corner, the width of the round button.
    const round = 34;
    for (let tries = 0; tries < 3; tries++) {
      const x = fromRight ? window.innerWidth - at - round / 2 : at + round / 2;
      const other = floatingAt(x, window.innerHeight - margin - round / 2, this.host);
      if (!other) break;
      at = Math.round(fromRight ? window.innerWidth - other.left + 8 : other.right + 8);
    }
    const place = `${placed.className} ${spot} ${at}`;
    if (place === this.launcherAt) return;
    this.launcherAt = place;
    placed.style.right = fromRight ? `${at}px` : 'auto';
    placed.style.left = fromRight ? '' : `${at}px`;
  }

  /** The button that is left while the editor is hidden. It says when something waits, is being done, or went wrong. */
  private renderLauncher(): void {
    const { pending, sent, moving, bad, toPick, decide } = this.tally();
    const waiting = pending + decide + toPick;
    const busy = this.agentStatus().state === 'busy' || sent + moving > 0;
    // While the page is recorded, the control that stops it is all there is of the editor.
    const hidden = this.open || this.recorder.on;
    if (!this.changed('launcher', hidden, waiting, bad, busy)) return;
    this.launcher.className = `launcher ${hidden ? '' : 'on'} ${bad ? 'bad' : ''}`;
    const says = bad
      ? `${bad} ${bad === 1 ? 'change' : 'changes'} could not be done`
      : busy
        ? 'The agent is working'
        : waiting
          ? `${waiting} waiting for you`
          : '';
    this.stepAside();
    const label = `Show Last Word (${ALT}L)${says ? `. ${says}` : ''}`;
    this.launcher.title = label;
    this.launcher.setAttribute('aria-label', label);
    this.launcher.replaceChildren(
      ...solid([
        glyph('pencil'),
        busy ? h('span', { class: 'ring' }) : null,
        bad ? h('span', { class: 'badge' }, '!') : waiting ? h('span', { class: 'badge' }, String(waiting)) : null,
      ]),
    );
  }

  /** The button for the model and the effort, and the menu it opens. The line pressed keeps the keyboard. */
  private picker(model: string, effort: string): HTMLElement {
    const fresh = this.pickerOpen && !this.pickerDrawn;
    this.pickerDrawn = this.pickerOpen;
    return modelPicker({
      model,
      effort,
      open: this.pickerOpen,
      fresh,
      pick: (choice, line) => {
        this.focusLine = line;
        this.session.setAgent(choice);
      },
      toggle: () => {
        this.pickerOpen = !this.pickerOpen;
        this.focusLine = this.pickerOpen ? `model:${model}` : 'choice';
        this.render();
      },
    });
  }

  /** A press anywhere but in the menu for the model and the effort closes it. */
  private leavePicker(event: Event): void {
    if (!this.pickerOpen) return;
    if (event.composedPath().some((node) => node instanceof HTMLElement && node.classList.contains('picker'))) return;
    this.pickerOpen = false;
    this.render();
  }

  /**
   * Fits the head of the agent's card to its width without cutting a word. Each thing it can say in less room
   * is tried in turn until the line fits: the agent's words shorter, then not at all, since its spinner or dot
   * still says how it is; then the Stop button without its word; then where the changes stand with its later
   * parts counted together, and at last its first part alone. What is left out is in the titles of the buttons,
   * and in the list and the conversation the buttons open.
   * Fitted again when the card is drawn, shown or resized.
   */
  private fitHead(): void {
    const fit = this.headFit;
    const width = this.head.clientWidth;
    if (!fit || fit.width === width) return;
    fit.width = width;
    // Hidden, it has no width: it is fitted when it shows.
    if (!width) return;
    const fits = (): boolean => this.head.scrollWidth <= this.head.clientWidth;
    const tries: (() => void)[] = [];
    this.head.classList.remove('tight');
    fit.count.textContent = fit.summary;
    if (fit.stop) fit.stop.hidden = false;
    const words = fit.words;
    words.hidden = false;
    words.textContent = fit.says[0] ?? '';
    for (const say of fit.says.slice(1)) tries.push(() => (words.textContent = say));
    tries.push(() => (words.hidden = true));
    if (fit.stop) {
      const stop = fit.stop;
      tries.push(() => (stop.hidden = true));
    }
    for (let kept = fit.parts.length - 1; kept >= 1; kept--) {
      const more = fit.parts.slice(kept).reduce((sum, part) => sum + part.count, 0);
      const text = [...fit.parts.slice(0, kept).map((part) => part.text), `${more} more`].join(' · ');
      tries.push(() => (fit.count.textContent = text));
    }
    // At the narrowest, the part that matters most: what went wrong, else what waits for the person.
    if (fit.parts.length > 1) tries.push(() => (fit.count.textContent = fit.parts[0]?.text ?? ''));
    for (const next of tries) {
      if (fits()) return;
      next();
    }
    // A window narrower than anything the card is made for: it cuts what it must, as a last resort.
    if (!fits()) this.head.classList.add('tight');
  }

  private togglePanel(tab: 'changes' | 'agent'): void {
    this.panelOpen = !(this.panelOpen && this.tab === tab);
    this.tab = tab;
    // Whoever opens the conversation can write to the agent at once. Not left to the next
    // drawing, which waits for the button to be let go: what is typed meanwhile would be lost.
    if (this.panelOpen && tab === 'agent') this.message.focus({ preventScroll: true });
    this.render();
  }

  /** The agent's card: what it is doing, what waits to be sent, the conversation when it is open, and a place to write. */
  private renderDock(): void {
    const { edits, pending, sent: waiting, moving, checking, bad, toPick, decide } = this.tally();
    const status = this.agentStatus();
    const own = this.session.state.agent.own;
    // When all that is left is what has landed, the card's first line has the one button that clears it.
    const clears = !!edits.length && !(bad || pending || waiting || moving || checking || toPick || decide);
    this.dockPlace.place();
    this.dock.classList.toggle('on', this.open);
    this.dock.classList.toggle('open', this.panelOpen);

    if (this.changed('head', pending, waiting, moving, checking, bad, edits.length, toPick, decide, status, this.panelOpen, this.tab, own?.running)) {
      // The changes come first: what went wrong, what waits for the person, what is on its way.
      const parts = [
        { count: bad, text: `${bad} could not be done` },
        { count: pending, text: `${pending} to send` },
        { count: waiting, text: `${waiting} waiting` },
        { count: moving, text: `${moving} with the agent` },
        { count: checking, text: `${checking} being checked` },
        { count: toPick, text: `${toPick} to pick` },
        { count: decide, text: `${decide} to decide` },
      ].filter((part) => part.count);
      const done = (edit: Edit): boolean => edit.status === 'landed' && !toDecide(edit);
      const landed = edits.filter(done).length;
      // Asked at the press, not when the button was drawn: the list may have changed under the same count.
      const clear = (): void => this.session.dismiss(this.changes().filter(done).map((edit) => edit.id));
      const tone = bad ? 'failed' : moving || checking || waiting ? 'working' : pending || toPick || decide ? 'pending' : landed ? 'landed' : 'none';
      // Each of the two opens its own part of the card and closes it again: the one that is open looks pressed.
      const open = (tab: 'changes' | 'agent'): boolean => this.panelOpen && this.tab === tab;
      // A note that was rejected did not land: its change was put back.
      const back = edits.filter((edit) => done(edit) && edit.undo).length;
      const finished = [
        { count: landed - back, text: `${landed - back} landed` },
        { count: back, text: `${back} put back` },
      ].filter((part) => part.count);
      const shown = parts.length ? parts : finished;
      const summary = shown.map((part) => part.text).join(' · ') || 'No changes yet';
      const agentSays = `${status.label}. ${open('agent') ? 'Close the conversation (Esc)' : 'Open the conversation'}`;
      // An agent that is there needs no words. One that is working, or missing, does, as far as there is room for them.
      const says = status.state === 'ready' ? ['Agent'] : [status.label, ...(status.short ? [status.short] : [])];
      const count = h('span', { class: 'count' }, summary);
      const words = h('span', { class: 'text' }, says[0] ?? '');
      const stop = own?.running ? h('span', null, 'Stop') : null;
      this.head.replaceChildren(
        ...solid([
          h(
            'button',
            {
              class: `changes ${open('changes') ? 'on' : ''}`,
              type: 'button',
              'data-tone': tone,
              'aria-expanded': String(open('changes')),
              title: `${summary}. ${open('changes') ? 'Close the list (Esc)' : 'Every change, on every page'}`,
              onclick: () => this.togglePanel('changes'),
            },
            // A working agent turns on its own button. The changes it has are not shown turning a second time.
            tone === 'working' && status.state !== 'busy'
              ? h('span', { class: 'spinner' })
              : tone === 'landed'
                ? glyph('check')
                : tone === 'failed'
                  ? glyph('alert')
                  : h('span', { class: 'dot' }),
            count,
          ),
          // Nothing is left to do about changes that landed. One press takes them off the list.
          clears ? button('Clear', clear, 'quiet clear') : null,
          h('span', { class: 'grow' }),
          stop
            ? h('button', { class: 'btn quiet', type: 'button', title: 'Stop', 'aria-label': 'Stop', onclick: () => this.session.stopAgent() }, glyph('stop'), stop)
            : null,
          h(
            'button',
            {
              class: `agent ${status.state} ${open('agent') ? 'on' : ''}`,
              type: 'button',
              'aria-expanded': String(open('agent')),
              title: agentSays,
              'aria-label': agentSays,
              onclick: () => this.togglePanel('agent'),
            },
            status.state === 'busy' ? h('span', { class: 'spinner' }) : h('span', { class: 'dot' }),
            words,
          ),
          tool(`Hide Last Word (${ALT}L)`, [glyph('hide')], () => this.setOpen(false), 'hide'),
        ]),
      );
      this.headFit = { count, summary, parts: shown, words, says, stop, width: 0 };
    }
    this.fitHead();

    const writes = this.session.state.writes !== false;
    // How many there are to send is said once, on the line above.
    if (this.changed('send', !!pending, writes)) {
      this.sendAll.replaceChildren(
        ...solid([
          pending
            ? h(
                'button',
                {
                  class: 'send',
                  type: 'button',
                  title: writes
                    ? `Send (${MOD}↵). A plain text change is written into the code at once; the rest goes to the agent`
                    : `Send (${MOD}↵). Everything goes to the agent`,
                  onclick: () => void this.send(),
                },
                glyph('send'),
                h('span', { class: 'label' }, 'Send'),
                h('kbd', null, `${MOD}↵`),
              )
            : null,
        ]),
      );
    }

    const picks = startsClaudeCode(this.session.state.agent);
    if (!picks) this.pickerOpen = this.pickerDrawn = false;
    if (this.changed('controls', this.live, picks, own?.model, own?.effort, this.pickerOpen)) {
      // Drawing these again replaces the button that has the keyboard: the one in its place gets it back.
      const focused = this.root.activeElement;
      const had = focused instanceof HTMLElement && this.controls.contains(focused) ? focused.dataset.line : undefined;
      this.focusLine ??= had ?? null;
      const controls: Child[] = [];
      if (picks && own) controls.push(this.picker(own.model, own.effort ?? ''));
      controls.push(
        h(
          'button',
          {
            class: `switch ${this.live ? 'on' : ''}`,
            type: 'button',
            role: 'switch',
            'aria-checked': String(this.live),
            // Explained in the editor's own words, and given the keyboard back when it is drawn again.
            [EXPLAIN_ATTR]: 'live',
            'data-line': 'live',
            onclick: () => this.setLive(!this.live),
          },
          h('i'),
          'Live',
        ),
      );
      this.controls.replaceChildren(...solid(controls));
    }
    // A line of the menu that was pressed is drawn again with its tick, and the menu's button opens and closes it:
    // the keyboard stays where it was put.
    if (this.focusLine) {
      const line = [...this.controls.querySelectorAll<HTMLElement>('[data-line]')].find((one) => one.dataset.line === this.focusLine);
      line?.focus({ preventScroll: true });
      this.focusLine = null;
    }

    if (!this.panelOpen) {
      delete this.sigs.pane;
      return;
    }
    // A list that was out of sight has lost its place: the conversation opens at its end.
    if (this.changed('pane', this.tab)) delete this.sigs.feed;
    this.changesPane.style.display = this.tab === 'changes' ? '' : 'none';
    this.agentPane.style.display = this.tab === 'agent' ? '' : 'none';
    if (this.tab === 'changes') this.renderChanges(edits, clears);
    else this.renderAgent();
  }

  /** The list of every change, and of the wordings that wait. `clears` says that the card's first line has a button to clear it. */
  private renderChanges(edits: Edit[], clears: boolean): void {
    const agent = this.session.state.agent;
    const page = this.session.page;
    // In how many places this page shows each change. One on another page is counted once.
    const placesOf = new Map(edits.map((edit) => [edit, edit.page === page ? this.session.places(edit) : 1]));
    const rows = edits.map((edit) => [edit.id, edit.status, edit.updatedAt, placesOf.get(edit)]);
    const wordings = this.session.state.variations;
    const asked = wordings.map((request) => [request.id, request.status, request.options.length]);
    if (!this.changed('changes', rows, asked, page, agent.waiting, agent.connected, agent.own, clears)) return;

    const pending = edits.filter((edit) => edit.status === 'pending').map((edit) => edit.id);
    // A note that waits for a yes or a no is not cleared away with what is done.
    const finished = edits.filter((edit) => edit.status === 'landed' && !toDecide(edit)).map((edit) => edit.id);
    const pages = [...new Set(edits.map((edit) => edit.page))].sort((a, b) => Number(b === page) - Number(a === page));
    // Over the list, only what is done with all of it. How many there are, and on which pages, the card says already.
    const actions = solid([
      pending.length ? button('Discard unsent', () => pending.forEach((id) => this.session.discard(id)), 'quiet danger') : null,
      finished.length && !clears ? button('Clear landed', () => this.session.dismiss(finished), 'quiet') : null,
    ]);
    this.changesTop.replaceChildren(...solid([actions.length ? h('span', { class: 'grow' }) : null, ...actions]));
    this.changesTop.style.display = actions.length ? '' : 'none';

    const list: Child[] = [];
    for (const path of pages) {
      const here = edits.filter((edit) => edit.page === path);
      list.push(
        h(
          'div',
          { class: 'group' },
          path === page ? 'This page' : path,
          h('span', null, `· ${here.length}`),
          h('span', { class: 'grow' }),
          path === page ? null : h('button', { type: 'button', onclick: () => location.assign(path) }, 'Go to page'),
        ),
      );
      for (const edit of here) {
        const places = placesOf.get(edit) ?? 1;
        list.push(
          h(
            'button',
            { class: 'row', type: 'button', 'data-tone': edit.status, onclick: () => this.reveal(edit) },
            glyph(edit.kind === 'note' ? 'note' : 'pencil'),
            h(
              'span',
              { class: 'what' },
              h('div', null, ...summary(edit)),
              h('small', null, statusLine(edit, agent) + (toDecide(edit) ? ' · yours to decide' : '') + (places > 1 ? ` · ${places} places` : '')),
            ),
          ),
        );
      }
    }
    if (wordings.length) {
      list.push(h('div', { class: 'group' }, 'Other wordings', h('span', null, `· ${wordings.length}`)));
      for (const request of wordings) {
        const state =
          request.status === 'done'
            ? `${request.options.length} to pick from`
            : request.status === 'failed'
              ? 'Could not be written'
              : 'Being written…';
        list.push(
          h(
            'button',
            {
              class: 'row',
              type: 'button',
              'data-tone': request.status === 'done' ? 'pending' : request.status === 'failed' ? 'failed' : 'working',
              onclick: () => this.revealWordings(request),
            },
            glyph('layers'),
            h('span', { class: 'what' }, h('div', null, `“${clip(request.text, 44)}”`), h('small', null, state + (request.page === page ? '' : ` · on ${request.page}`))),
          ),
        );
      }
    }
    if (!edits.length && !wordings.length) {
      // That there are none, the line that opened the list says.
      list.push(h('div', { class: 'empty' }, 'Switch on “Edit text” and click any text, or “Note” and click anything. Go from page to page: everything is kept here until you send it.'));
    }
    this.changesList.replaceChildren(...solid(list));
  }

  private renderAgent(): void {
    const { agent, activity } = this.session.state;
    const own = agent.own;
    const reopened = this.sigs.feed === undefined;
    const writes = this.session.state.writes !== false;
    if (this.changed('feed', activity[activity.length - 1]?.id, activity.length, own?.running, writes)) {
      const atEnd = reopened || this.feed.scrollHeight - this.feed.scrollTop - this.feed.clientHeight < 48;
      const last = activity[activity.length - 1];
      const lines = activity.map((line) => this.feedLine(line, !!own?.running && line === last));
      if (!lines.length) {
        lines.push(
          h(
            'div',
            { class: 'empty' },
            startsClaudeCode(agent)
              ? `${writes ? 'A plain change of words is written into the code by the dev server itself. Anything else' : 'What you send'} is carried out by Claude Code, which the dev server starts for you. What it does shows up here as it happens, and the page updates by itself. You can also write to it below.`
              : 'What the agent does with your changes shows up here.',
          ),
        );
      }
      this.feed.replaceChildren(...lines);
      if (atEnd) this.feed.scrollTop = this.feed.scrollHeight;
    }

    if (this.changed('help', own, agent.connected, agent.waiting)) {
      const setup = h('code', null, 'npx --no lastword setup --mcp');
      let text: Child[] | null = null;
      if (own?.enabled && own.available === false && !agent.connected) {
        text = [`${own.reason ?? 'Claude Code was not found.'} Install Claude Code, or connect an agent of your own: run `, setup, ' and tell it “Watch for Last Word edits.”'];
      } else if (!own?.enabled && !agent.connected) {
        // That there is none, the agent's button says above this.
        text = ['To connect one, run ', setup, ' once, restart your agent, and tell it “Watch for Last Word edits.”'];
      } else if (!own?.enabled && !agent.waiting) {
        text = ['Your agent is connected but not listening right now. It may be waiting for you to approve a step in its terminal. Otherwise tell it “Apply my Last Word edits.”'];
      } else if (agent.waiting) {
        text = ['Your own agent is listening, so what you send goes to it.'];
      }
      this.help.style.display = text ? '' : 'none';
      this.help.replaceChildren(...solid(text ?? []));
    }
  }

  private feedLine(line: AgentActivity, now: boolean): HTMLElement {
    if (line.kind === 'person' || line.kind === 'say') return h('div', { class: `line ${line.kind}` }, line.text);
    const mark =
      line.kind === 'done'
        ? 'check'
        : line.kind === 'failed'
          ? 'alert'
          : line.kind === 'stopped'
            ? 'stop'
            : line.kind === 'start' || line.kind === 'handed'
              ? 'send'
              : /^(Changing|Writing)/.test(line.text)
                ? 'pencil'
                : /^(Searching|Looking)/.test(line.text)
                  ? 'search'
                  : 'file';
    return h('div', { class: `line ${line.kind} ${now ? 'now' : ''}` }, now ? h('span', { class: 'spinner', style: 'margin-top:1px' }) : glyph(mark), h('span', null, line.text));
  }

  /** Shows where a change is: on this page, or by going to the page it was made on. */
  private reveal(edit: Edit): void {
    if (edit.page !== this.session.page) {
      location.assign(edit.page);
      return;
    }
    this.panelOpen = false;
    // A change that landed a while ago has no marker any more. Asked for, it gets one back.
    this.revealed.add(edit.id);
    this.renderMarkers();
    const marker = [...this.markers.values()].find((item) => item.ids.includes(edit.id));
    if (marker) {
      marker.key.scrollIntoView({ block: 'center', behavior: 'smooth' });
      this.openItems(marker.ids, marker.key, () => markedRect(marker));
    } else {
      this.openItems([edit.id], null, () => this.dock.getBoundingClientRect());
    }
    this.render();
  }

  /**
   * The card beside the text that is being retyped: a place to say what should change about it,
   * other ways to say it, and the way to its code. Its buttons leave the caret in the text.
   */
  private renderSheet(): void {
    const active = this.session.active;
    const node = this.focusText;
    if (active) {
      const preview = !!active.editId;
      const shared = node ? this.session.shared(node) : 0;
      if (!this.changed('sheet', 'active', this.ident(active), this.ident(node), preview, shared, this.wordingCount, this.live)) return;
      const target = preview ? active.clone : active.block;
      const noWordings = !node || preview;
      this.sheet.replaceChildren(
        ...solid([
          h(
            'button',
            {
              class: 'field',
              type: 'button',
              title: 'Leave a note for the agent',
              onmousedown: keepCaret,
              onclick: () => {
                const selection = document.getSelection();
                const quote = selection && !selection.isCollapsed && active.clone.contains(selection.anchorNode) ? selection.toString() : '';
                this.session.commit();
                this.openNote(target.isConnected ? target : active.block, undefined, quote.trim() || undefined);
                this.render();
              },
            },
            'What should change about this text?',
          ),
          h(
            'div',
            { class: `do ${noWordings ? 'off' : ''}` },
            h(
              'button',
              {
                class: 'go',
                type: 'button',
                title: 'Other ways to say it',
                disabled: noWordings,
                onmousedown: keepCaret,
                onclick: () => {
                  this.session.commit();
                  if (node?.isConnected) this.openWordings(node);
                  this.render();
                },
              },
              glyph('layers'),
              h('span', { class: 'label' }, 'See variations'),
            ),
            counter(
              this.wordingCount,
              (to) => {
                this.wordingCount = wordingsToAsk(to);
                this.render();
              },
              true,
            ),
          ),
          line('code', 'Open in code editor', () => this.openInEditor(node?.isConnected ? node : active.block), `${ALT}click`, true),
          shared ? h('div', { class: 'info' }, h('strong', null, `Also changes ${shared} other ${shared === 1 ? 'place' : 'places'}`)) : null,
          h('div', { class: 'rule' }),
          // With Live on, a text that is done is sent a moment later: that is what the line says.
          this.live
            ? line('send', 'Send', () => this.session.commit(), h('kbd', null, '↵'), true)
            : line('check', 'Done', () => this.session.commit(), h('kbd', null, '↵'), true),
        ]),
      );
    } else if (this.selected && this.on) {
      const block = this.selected;
      if (!this.changed('sheet', 'picked', this.ident(block), this.ident(node))) return;
      this.sheet.replaceChildren(
        h('div', { class: 'info' }, glyph('lock'), 'Data, not written in your code'),
        h(
          'button',
          {
            class: 'field',
            type: 'button',
            title: 'Leave a note for the agent',
            onclick: () => {
              this.openNote(block);
              this.render();
            },
          },
          'What should change here?',
        ),
        line('code', 'Open in code editor', () => this.openInEditor(this.focusText?.isConnected ? this.focusText : block), `${ALT}click`),
      );
    } else if (this.changed('sheet', 'none')) {
      this.sheet.replaceChildren();
    }
  }

  /**
   * A marker on everything that waits, is on its way, or went wrong. One that has landed
   * says so for a moment and then goes, so the page is seen as it now is.
   */
  private renderMarkers(): void {
    /** What one marker is for: the nodes it covers, and what was changed, noted or asked for there. */
    type Group = { nodes: (HTMLElement | Text)[]; edits: Edit[]; wordings: Wording[] };
    const groups = new Map<Element, Group>();
    const groupOf = (key: Element): Group => {
      let group = groups.get(key);
      if (!group) groups.set(key, (group = { nodes: [], edits: [], wordings: [] }));
      return group;
    };
    const now = Date.now();
    let nextGoes = Infinity;
    const activeId = this.session.active?.editId;
    for (const edit of this.open ? this.session.pageEdits() : []) {
      if (edit.id === activeId) continue;
      let lasts = true;
      if (edit.status !== 'landed') {
        this.unfinished.add(edit.id);
        this.landedAt.delete(edit.id);
      } else {
        // One that had landed before this page was opened has nothing new to say.
        if (!this.landedAt.has(edit.id)) this.landedAt.set(edit.id, this.unfinished.has(edit.id) ? now : 0);
        const goes = this.landedAt.get(edit.id)! + LANDED_MARK_MS;
        lasts = goes > now;
        if (lasts) nextGoes = Math.min(nextGoes, goes);
        // What the agent made of a note is for the person to judge. Until they resolve or reject it,
        // its marker stays, on a page that was loaded since as well.
        if (toDecide(edit)) lasts = true;
      }
      for (const anchor of this.session.anchors(edit)) {
        const key = anchor instanceof Text ? (blockFor(anchor) ?? anchor.parentElement) : anchor;
        if (!key) continue;
        if (!lasts && !this.revealed.has(edit.id) && !this.showsItems(key)) continue;
        const group = groupOf(key);
        if (!group.nodes.includes(anchor)) group.nodes.push(anchor);
        if (!group.edits.includes(edit)) group.edits.push(edit);
      }
    }
    for (const request of this.open ? this.session.state.variations : []) {
      // While their card is open, it is the card that shows them.
      if (this.pop?.kind === 'wordings' && this.pop.request?.() === request.id) continue;
      const node = this.session.textFor(request);
      const key = node && (blockFor(node) ?? node.parentElement);
      // A text that is being retyped is shown by its copy, which has the card beside it.
      if (!node || !key || this.session.active?.block.contains(node)) continue;
      const group = groupOf(key);
      if (!group.nodes.includes(node)) group.nodes.push(node);
      group.wordings.push({ request, node });
    }
    window.clearTimeout(this.fadeTimer);
    if (nextGoes !== Infinity) this.fadeTimer = window.setTimeout(() => this.render(), nextGoes - now + 40);

    for (const [key, marker] of this.markers) {
      if (groups.has(key)) continue;
      this.pins.remove(marker.pin);
      this.markers.delete(key);
      if (!this.showsItems(key)) continue;
      // The page put another element in place of this one, as a version tried in the code may: the card goes with
      // the old element, and is drawn again on the new one. That is not the person leaving a trial.
      this.redrawn = true;
      this.closePopover();
      this.redrawn = false;
    }
    const agent = this.session.state.agent;
    for (const [key, group] of groups) {
      let marker = this.markers.get(key);
      if (!marker) {
        const pin = this.pins.create(4, true);
        const made: Marker = { key, pin, button: h('button', { class: 'marker', type: 'button' }), nodes: [], boxed: false, ids: [], wordings: [], sig: '', wide: 0 };
        made.button.addEventListener('click', () => {
          if (this.showsItems(key)) this.closePopover();
          else if (!made.ids.length && made.wordings.length) this.openWordings(made.wordings[0].node, made.wordings[0].request);
          else this.openItems(made.ids, key, () => markedRect(made));
          this.render();
        });
        pin.root.append(made.button);
        this.markers.set(key, (marker = made));
      }
      marker.nodes = group.nodes;
      marker.boxed = group.nodes.some((node) => node instanceof HTMLElement && holdsBlocks(node));
      marker.ids = group.edits.map((edit) => edit.id);
      marker.wordings = group.wordings;
      const asked = group.wordings.map((wording) => wording.request.status);
      // Wordings that are there wait for the person, like a change that was not sent yet.
      const askedTone = asked.includes('failed') ? 'failed' : asked.includes('done') ? 'pending' : 'working';
      const tone = group.edits.length ? toneOf(group.edits) : askedTone;
      const texts = group.edits.filter((edit) => edit.kind !== 'note').length;
      const notes = group.edits.length - texts;
      const open = this.showsItems(key);
      // A version in the code is not forgotten when its card is closed: the marker carries the dot of its tab.
      const inCode = group.edits.some(versionInCode);
      const sig = `${tone}|${texts}|${notes}|${open}|${asked.join()}|${inCode}`;
      if (sig === marker.sig) continue;
      marker.sig = sig;
      marker.wide = 0;
      marker.button.className = `marker ${open ? 'open' : ''}`;
      marker.button.dataset.tone = tone;
      const what = [
        texts ? (texts === 1 ? 'a text change' : `${texts} text changes`) : '',
        notes ? (notes === 1 ? 'a note' : `${notes} notes`) : '',
        asked.length ? 'other wordings' : '',
      ].filter(Boolean).join(' and ');
      const state =
        group.edits.length === 1 && !asked.length
          ? statusLine(group.edits[0], agent) + (toDecide(group.edits[0]) ? (inRound(group.edits[0]) ? '. Open it to compare them' : '. Open it to go on, resolve or reject') : '')
          : !group.edits.length
            ? askedTone === 'pending'
              ? 'Pick one, or keep the original'
              : askedTone === 'failed'
                ? 'Could not be written'
                : 'Being written'
            : '';
      const label = `${what[0].toUpperCase()}${what.slice(1)}. ${state}`.trim();
      marker.button.title = label;
      marker.button.setAttribute('aria-label', label);
      marker.button.replaceChildren(
        ...solid([
          tone === 'working' ? h('span', { class: 'spinner' }) : tone === 'landed' ? glyph('check') : tone === 'failed' ? glyph('alert') : null,
          texts ? glyph('pencil') : null,
          notes ? glyph('note') : null,
          asked.length ? glyph('layers') : null,
          inCode ? h('span', { class: 'in-code' }) : null,
        ]),
      );
    }
  }

  // ---- Placing things on screen ----

  /** Places what the editor draws on every frame, for as long as there is something on the page to follow. */
  private loop(): void {
    if (this.looping) return;
    this.looping = true;
    const tick = (): void => {
      const idle = !this.on && !this.markers.size && !this.pop && !this.panelOpen;
      this.place();
      if (idle) {
        this.looping = false;
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  /** Puts everything the editor draws over the page where it belongs, as the page moves and changes. */
  private place(): void {
    if (this.peek.held) {
      // Held still until the button is let go.
      this.peek.place();
      return;
    }
    if (this.frames++ % 20 === 0) this.mount();
    this.showCursor(this.cursor);
    const active = this.session.active;
    const moving = !this.pins.settled;
    if (this.wasMoving && !moving) this.hoverAgain();
    this.wasMoving = moving;

    // What a note that is being written is for: it is picked, like a text that is retyped.
    const noting = this.on && this.pop?.kind === 'note' && this.pop.element instanceof HTMLElement ? this.pop.element : null;
    // What the pointer is over.
    const hover = this.on && this.hover && this.hover.block.isConnected && this.hover.block !== this.selected && this.hover.block !== noting ? this.hover : null;
    const hoverRect = hover ? hover.block.getBoundingClientRect() : null;
    if (hover && hoverRect && hoverRect.width > 0 && hoverRect.height > 0) {
      // The same box as the outline of what is picked, so that picking it moves nothing.
      size(this.hoverOutline, hoverRect.width + 8, hoverRect.height + 8);
      this.hoverOutline.classList.toggle('locked', !!this.hoverInfo?.locked);
      this.pins.place(this.hoverPin, hover.block, hoverRect.left - 4, hoverRect.top - 4);
      if (this.hoverInfo && !active) {
        if (this.tag.dataset.text !== this.hoverInfo.text) {
          this.tag.dataset.text = this.hoverInfo.text;
          this.tag.replaceChildren(...(this.hoverInfo.locked ? [glyph('lock')] : []), this.hoverInfo.text);
        }
        this.tag.classList.toggle('locked', this.hoverInfo.locked);
        const above = this.spots.goesAbove('tag', hover.block, () => hoverRect.top - 27 > 4);
        this.pins.place(this.tagPin, hover.block, Math.max(4, hoverRect.left - 4), above ? hoverRect.top - 27 : hoverRect.bottom + 7);
      } else {
        this.tagPin.show(false);
      }
    } else {
      this.hoverPin.show(false);
      this.tagPin.show(false);
    }

    // What is being retyped or is picked.
    const reworded = this.pop?.kind === 'wordings' && this.pop.element instanceof HTMLElement ? this.pop.element : null;
    const subject = active?.clone ?? reworded ?? (this.on ? (this.selected ?? noting) : null);
    const subjectRect = subject?.isConnected ? subject.getBoundingClientRect() : null;
    if (subject && subjectRect && subjectRect.width > 0 && subjectRect.height > 0) {
      size(this.activeOutline, subjectRect.width + 8, subjectRect.height + 8);
      this.pins.place(this.activePin, subject, subjectRect.left - 4, subjectRect.top - 4);
      // While another card is open for the same text, this one makes way for it.
      if (this.sheet.childNodes.length && !this.pop) {
        this.sheetPin.show(true);
        const box = this.sheetPin.el.getBoundingClientRect();
        const at = this.spots.beside('sheet', subject, subjectRect, box, fillsLine(subject));
        this.pins.place(this.sheetPin, subject, Math.round(at.left), Math.round(at.top));
        arriveFrom(this.sheet, at, subjectRect, box);
      } else {
        this.sheetPin.show(false);
      }
    } else {
      this.activePin.show(false);
      this.sheetPin.show(false);
    }

    // The markers, beside what they are about and clear of its words.
    for (const marker of this.markers.values()) {
      let spot = markerSpot(marker, marker.wide || MARKER_SIZE);
      if (!spot) {
        marker.pin.show(false);
        continue;
      }
      marker.pin.show(true);
      if (!marker.wide) {
        // Measured once it is shown, and placed again for the width it has.
        marker.wide = marker.button.offsetWidth;
        if (marker.wide) spot = markerSpot(marker, marker.wide) ?? spot;
      }
      const wide = marker.wide || MARKER_SIZE;
      this.pins.place(marker.pin, marker.key.isConnected ? marker.key : null, spot.left, spot.top);
      // A marker would otherwise show through a header its element has scrolled under.
      if (!moving || this.markers.size <= 30) marker.button.toggleAttribute('data-covered', covered(marker.key, spot.left + wide / 2, spot.top + MARKER_SIZE / 2));
    }

    this.peek.place();

    const pop = this.pop;
    if (pop) {
      const rect = pop.rect();
      if (!rect) {
        // An element that left the page was replaced, as a version tried in the code may be: as when its marker goes,
        // the card is drawn again on the new one.
        this.redrawn = pop.kind === 'items' && !!pop.element && !pop.element.isConnected;
        this.closePopover();
        this.redrawn = false;
      } else {
        this.popPin.show(true);
        // A marker's place is taken from what its element holds, and the marker itself. Its card keeps clear of the whole element.
        const own = pop.kind === 'items' && pop.element?.isConnected ? pop.element.getBoundingClientRect() : null;
        const left = own ? Math.min(own.left, rect.left) : rect.left;
        const around = own ? new DOMRect(left, rect.top, Math.max(own.right, rect.right) - left, rect.height) : rect;
        const box = this.popPin.el.getBoundingClientRect();
        // Versions being compared are kept in sight, the largest of them, wherever the window has room for that.
        const keep = (own && pop.compared?.(own)) || undefined;
        const at = this.spots.beside('pop', pop, rect, box, !!pop.wide, 0, around, keep);
        this.pins.place(this.popPin, pop.element?.isConnected ? pop.element : null, Math.round(at.left), Math.round(at.top));
        arriveFrom(this.popover, at, rect, box);
      }
    }
    // Not in the middle of a scroll: the tools would chase the text up and down the window.
    if (!moving) {
      // Measured on the pins, not the cards: a card is scaled as it comes in, and the tools would move with it.
      const shown = (pin: Pin): DOMRect | null => (pin.shown ? pin.el.getBoundingClientRect() : null);
      this.rail.place([subjectRect, shown(this.sheetPin), shown(this.popPin)]);
    }
    this.pins.sweep();
  }
}

/**
 * Whether a program drives this browser, as an end-to-end test or an agent that takes a screenshot does.
 * Neither is a person editing copy, and both should meet the app as it is: no button to click by mistake,
 * nothing of the editor's in the picture. Such a browser gets the editor only when it asks for it.
 */
function driven(): boolean {
  if (!navigator.webdriver) return false;
  try {
    return localStorage.getItem('lastword:driven') !== '1';
  } catch {
    // Storage is blocked, so it cannot have asked.
    return true;
  }
}

function start(): void {
  const config = window.__lastWord;
  if (!config || window.__lastWordLoaded || !document.body) return;
  window.__lastWordLoaded = true;
  if (driven()) {
    console.info("Last Word stays out of a browser that a program drives. To have it there, run localStorage.setItem('lastword:driven', '1') and load the page again.");
    return;
  }
  new Editor(config);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
else start();
