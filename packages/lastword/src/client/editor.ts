import { type AgentActivity, type ClientConfig, type Edit, type HubState, type Look, PAGE_TAG, type VariationRequest } from '../shared/protocol.js';
import { agentWhy } from '../shared/why.js';
import { HubClient } from './api.js';
import {
  CLONE_ATTR,
  HOST_TAG,
  PEEK_ATTR,
  STAMP_ATTR,
  STAYS_ATTR,
  VEILED_ATTR,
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
import { groundOf, lookElement } from './look.js';
import { type Pin, Pins } from './pins.js';
import { type Before, Session } from './session.js';
import { css, icon, pageCss } from './styles.js';
import { Tips } from './tip.js';
import { beforeComposing, cutFrom, keepUnseen, selectAllOf, typeInto } from './unseen.js';

declare global {
  interface Window {
    __lastWord?: ClientConfig;
    __lastWordLoaded?: boolean;
  }
}

type Child = Node | string | null | undefined | false;

/** Builds an element. `html` is only ever given the editor's own icons, never text from the page. */
function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> | null = null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') element.className = String(value);
    else if (key === 'html') element.innerHTML = String(value);
    else if (key.startsWith('on') && typeof value === 'function') element.addEventListener(key.slice(2), value as EventListener);
    else element.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children) if (child !== null && child !== undefined && child !== false) element.append(child);
  return element;
}

const solid = (children: Child[]): (Node | string)[] => children.filter((child): child is Node | string => !!child);

/** A toolbar button. It never takes focus, so the caret stays where the person is typing. */
function tool(label: string, content: Child[], action: () => void, extra = '', disabled = false): HTMLButtonElement {
  return h(
    'button',
    {
      class: `tool ${extra}`,
      type: 'button',
      title: label,
      'aria-label': label,
      disabled,
      onmousedown: (event: Event) => event.preventDefault(),
      onclick: () => action(),
    },
    ...content,
  );
}

function button(label: string, action: () => void, extra = '', content: Child[] = []): HTMLButtonElement {
  return h('button', { class: `btn ${extra}`, type: 'button', onclick: () => action() }, ...content, label);
}

const glyph = (name: string): HTMLElement => h('span', { html: icon(name), style: 'display:contents' });

/** Keeps the caret where the person is typing when one of the editor's own buttons is pressed. */
const keepCaret = (event: Event): void => event.preventDefault();

/**
 * A line of a card: an icon, what it does, and a hint at its end.
 * `keep` leaves the caret in the text the card belongs to.
 */
function line(name: string, label: string, action: () => void, hint: Child = null, keep = false, disabled = false): HTMLButtonElement {
  return h(
    'button',
    { class: 'do', type: 'button', disabled, onmousedown: keep ? keepCaret : undefined, onclick: () => action() },
    glyph(name),
    h('span', { class: 'label' }, label),
    hint ? h('span', { class: 'hint' }, hint) : null,
  );
}

/** A number with a button on each side of it. */
function counter(count: number, change: (to: number) => void, keep = false): HTMLElement {
  const press = (label: string, sign: string, to: number): HTMLElement =>
    h('button', { type: 'button', 'aria-label': label, onmousedown: keep ? keepCaret : undefined, onclick: () => change(to) }, sign);
  return h('span', { class: 'stepper', title: 'How many to write' }, press('Fewer', '−', count - 1), h('span', null, String(count)), press('More', '+', count + 1));
}

/** How many other wordings can be asked for at once. */
const fewest = 2;
const most = 8;

/** Whether the caret is in an element that Space presses instead of typing into. */
function pressedBySpace(): boolean {
  const node = document.getSelection()?.anchorNode;
  const element = node instanceof Element ? node : node?.parentElement;
  return !!element?.closest('button, summary');
}
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = isMac ? '⌘' : 'Ctrl ';
const ALT = isMac ? '⌥' : 'Alt+';

function clip(text: string, length = 60): string {
  const flat = normalize(text);
  return flat.length > length ? `${flat.slice(0, length - 1)}…` : flat;
}

/** What a person would call an element, for the label that says what a note will be pinned to. */
function nameOf(element: Element): string {
  const tag = element.localName;
  if (/^h[1-6]$/.test(tag)) return 'this heading';
  const names: Record<string, string> = {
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
  return names[tag] ?? 'this part';
}

/** Whether a note is a message about the page, pinned to nothing. */
const aboutPage = (edit: Edit): boolean => edit.target.tag === PAGE_TAG;

/**
 * Whether what an agent made of a note waits for the person's yes or no. Until they resolve it,
 * reject it or answer it, the note is unfinished: it keeps its marker and is not cleared with the rest.
 */
const toDecide = (edit: Edit): boolean => edit.kind === 'note' && !aboutPage(edit) && edit.status === 'landed' && !edit.undo;

/** Whether a note has been answered by an agent, so that the person can answer back. */
const answered = (edit: Edit): boolean => edit.kind === 'note' && !aboutPage(edit) && (edit.status === 'landed' || edit.status === 'failed');

function statusLine(edit: Edit, agent: HubState['agent']): string {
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
      if (edit.undo) return 'Put back, says the agent';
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

/** What the editor does with a click: nothing, retype the text, or pin a note. */
type Mode = 'off' | 'edit' | 'note';

interface Target {
  block: HTMLElement;
  /** The framework's text node the person pointed at, when there is one. */
  node: Text | null;
}

interface Pop {
  kind: 'items' | 'note' | 'wordings';
  /** The element the popover is attached to. Null puts it above the agent's card. */
  element: Element | null;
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
  /** For other wordings: the request whose answers it shows. */
  request?: () => string | null;
}

/** Where a card sits against the part of the page it belongs to. */
interface Spot {
  side: 'right' | 'left' | 'below' | 'above' | 'over';
  /** For a card beside or over its part: how far it is moved to stay in the window, or to clear the element its part is in. */
  dx: number;
  dy: number;
}

/** One marker on the page: everything changed or noted on one element. */
interface Marker {
  key: Element;
  pin: Pin;
  button: HTMLButtonElement;
  nodes: (HTMLElement | Text)[];
  ids: string[];
  /** Other wordings that wait to be picked from, each with the text it is for. */
  wordings: Wording[];
  sig: string;
}

interface Wording {
  request: VariationRequest;
  node: Text;
}

/** The names Claude Code knows its models by. A project may set another, which is then listed too. */
const MODELS: [string, string][] = [
  ['', 'Default'],
  ['haiku', 'Haiku'],
  ['sonnet', 'Sonnet'],
  ['opus', 'Opus'],
  ['fable', 'Fable'],
];
/** How hard the agent thinks, as Claude Code names the levels. */
const EFFORTS: [string, string][] = [
  ['', 'Default'],
  ['low', 'Low'],
  ['medium', 'Medium'],
  ['high', 'High'],
  ['xhigh', 'Extra high'],
  ['max', 'Max'],
];
/** Where the person put the tools: at which side edge, and how far down the window their middle is, from 0 to 1. */
interface RailSpot {
  side: 'left' | 'right';
  at: number;
}
/** Where the agent's card sits on the bottom edge of the window. */
type DockSpot = 'left' | 'middle' | 'right';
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
/**
 * How wide a window has to be for the agent's card to have three places on its bottom edge: room for the card
 * in both corners at once, with a margin at each side and between them. The card is 372 pixels wide (`.dock` in
 * the styles). A narrower window, such as a phone's, has one place for it, the right corner, and nothing to drag.
 */
const ROOM_FOR_THREE = 2 * 372 + 3 * 12;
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
  /** Holds the picture of how an element looked before the agent's change, over that element. */
  private readonly lookPin: Pin;
  private readonly lookBox = h('div');
  /** The element whose earlier look is being shown: it is not drawn meanwhile. */
  private looking: HTMLElement | null = null;
  /** Pictures made ready to show, so that a press shows one at once. */
  private pictures = new WeakMap<Look, HTMLElement>();
  /** A "Hold to see before" that is held down: the page shows how it was, and the editor holds still. */
  private peeking: { end: (redraw?: boolean) => void } | null = null;
  /** Explanations of the editor's own buttons. */
  private readonly tips: Tips;

  /** The tools, down a side edge of the window: the right one, over the agent's card, until the person drags them. */
  private readonly rail = h('div', { class: 'surface rail', role: 'toolbar', 'aria-label': 'Last Word' });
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
  private readonly message = h('textarea', { placeholder: 'Ask for a change on this page…', rows: 1, 'aria-label': 'Message for the agent' });
  private readonly controls = h('div', { class: 'controls' });
  private readonly plane = h('button', { class: 'plane', type: 'button', title: 'Send to the agent (↵)', 'aria-label': 'Send to the agent', onclick: () => this.sendMessage() }, glyph('send'));
  private readonly composer = h('div', { class: 'composer' }, this.message, h('div', { class: 'under' }, this.controls, this.plane));
  private readonly dock = h('div', { class: 'surface dock' }, this.head, this.thread, this.sendAll, this.composer);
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
  private pop: Pop | null = null;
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
  private fadeTimer = 0;
  /** Whether each change goes to the agent as soon as it is made. */
  private live = false;
  private liveTimer = 0;
  /** Edits the person took back, which sending by itself leaves alone. */
  private held = new Set<string>();
  private sigs: Record<string, string> = {};
  private idents = new WeakMap<object, number>();
  private identCount = 0;
  private above: Record<string, boolean | undefined> = {};
  private aboveFor: Record<string, unknown> = {};
  private spots: Record<string, Spot | undefined> = {};
  private spotFor: Record<string, unknown> = {};
  /** How many other wordings are asked for. */
  private wordingCount = 4;
  /** Where the tools were last put, from the top of the window. */
  private railTop = NaN;
  /** Where the person dragged the tools to. Null leaves them where they start. */
  private railSpot: RailSpot | null = null;
  /** A press on the tools, which is a drag once it has moved. */
  private railDrag: { moved: boolean } | null = null;
  /** Whether the press that just ended was a drag, so that its click is not one on a tool. */
  private railDragged = false;
  /** What the tools last kept clear of. */
  private railParts: (DOMRect | null)[] = [];
  /** Where the person put the agent's card. In a window too narrow for three places it is in the right corner all the same. */
  private dockSpot: DockSpot = 'right';
  /** A press on the head of the agent's card, which is a drag once it has moved. */
  private dockDrag: { moved: boolean } | null = null;
  /** Whether the press that just ended was a drag of the card, so that its click is not one on a button of the card. */
  private dockDragged = false;
  private headFit: HeadFit | null = null;
  /** Whether the menu for the model and the effort is open, and which of its lines has the keyboard. */
  private pickerOpen = false;
  private pickerFocus: string | null = null;
  /** Whether the menu was already there the last time it was drawn: only a menu that opens comes in with a movement. */
  private pickerDrawn = false;
  /** Where the button was last put: the card's place, and how far from its edge, further when something else is there. */
  private launcherAt = '';
  private toastTimer = 0;
  private looping = false;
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
  private moves = 0;
  private clicks = 0;

  constructor(config: ClientConfig) {
    const api = new HubClient(config);
    this.session = new Session(api, { changed: () => this.render(), notify: (message) => this.toast(message) });

    this.root = this.host.attachShadow({ mode: 'open' });
    // An element the editor made is its own to name. One of the page's is, once React has it.
    this.pins = new Pins(this.host, css, (element) => !!cloneOf(element) || this.session.settledFor(element));
    this.pins.style(this.root);
    // Pins are children of the editor's element, and show through this slot.
    this.root.append(h('slot'), this.dock, this.toastBox, this.rail, this.launcher);
    this.tips = new Tips(this.root, (name) => this.explain(name));
    this.root.append(this.tips.el);
    this.hoverPin = this.pins.create(1, true);
    this.activePin = this.pins.create(2, true);
    this.tagPin = this.pins.create(3, true);
    // A card that belongs to a part of the page lies over the agent's card where the two meet.
    this.sheetPin = this.pins.create(200);
    this.popPin = this.pins.create(201);
    // Under everything else the editor draws: the picture stands where the element is.
    this.lookPin = this.pins.create(0, true);
    this.lookPin.root.append(this.lookBox);
    // While "Hold to see before" is held, these two stay in sight and the rest steps back.
    this.popPin.el.setAttribute(STAYS_ATTR, '');
    this.lookPin.el.setAttribute(STAYS_ATTR, '');
    this.hoverPin.root.append(this.hoverOutline);
    this.activePin.root.append(this.activeOutline);
    this.tagPin.root.append(this.tag);
    this.sheetPin.root.append(this.sheet);
    this.popPin.root.append(this.popover);
    document.head.append(h('style', { 'data-lw-style': true }, pageCss));
    this.mount();

    this.message.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
      event.preventDefault();
      this.sendMessage();
    });
    this.message.addEventListener('input', () => this.fitMessage());
    this.rail.addEventListener('pointerdown', (event) => this.onRailDown(event));
    // The click that ends a drag is not a press on the tool the drag started from.
    this.rail.addEventListener(
      'click',
      (event) => {
        if (!this.railDragged) return;
        this.railDragged = false;
        event.stopPropagation();
        event.preventDefault();
      },
      true,
    );
    // The agent's card is moved by its head. The click that ends a drag is no press on a button there.
    this.head.addEventListener('pointerdown', (event) => this.onDockDown(event));
    this.dock.addEventListener(
      'click',
      (event) => {
        if (!this.dockDragged) return;
        this.dockDragged = false;
        event.stopPropagation();
        event.preventDefault();
      },
      true,
    );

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
    new MutationObserver(() => this.keepReachable()).observe(this.host, { attributes: true });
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
    for (const type of ['click', 'auxclick', 'dblclick', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'touchend', 'submit', 'dragstart', 'contextmenu']) {
      window.addEventListener(type, (event) => this.onBlocked(event), capture);
    }
    window.addEventListener('keydown', (event) => this.onKey(event), capture);
    // What else is in the button's corner is looked at again when the window changes, and now and then:
    // the button of another tool is put there whenever that tool is ready.
    window.addEventListener('resize', () => {
      // A window that became too narrow for three places has the card in its right corner, and one that widened has it back where it was put.
      this.placeDock();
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
    window.addEventListener('drop', (event) => this.onDrop(event), capture);

    api.subscribe(
      (state) => this.session.setState(state),
      () => this.session.setOffline(),
    );
    try {
      this.live = localStorage.getItem('lastword:live') === '1';
      this.open = localStorage.getItem('lastword:open') === '1';
      const spot = JSON.parse(localStorage.getItem('lastword:tools') ?? 'null') as Partial<RailSpot> | null;
      if (spot && (spot.side === 'left' || spot.side === 'right') && typeof spot.at === 'number' && spot.at >= 0 && spot.at <= 1) {
        this.railSpot = { side: spot.side, at: spot.at };
      }
      const card = localStorage.getItem('lastword:card');
      if (card === 'left' || card === 'middle') this.dockSpot = card;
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
    if (!later || this.pressed || this.moves >= 40 || this.host.contains(document.activeElement)) return;
    this.moves++;
    parent.append(this.host);
    this.pins.retry();
  }

  private keepReachable(): void {
    for (const name of ['aria-hidden', 'data-aria-hidden', 'inert']) {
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
    try {
      localStorage.setItem('lastword:open', open ? '1' : '0');
    } catch {
      // Not remembered across reloads, nothing else is lost.
    }
    if (!open) {
      // A note that was being written is kept, as when the person clicks on.
      this.pop?.leave?.();
      this.setMode('off');
      this.closePopover();
      this.tips.hide();
      this.panelOpen = false;
      this.pickerOpen = false;
      this.revealed.clear();
      const focused = this.root.activeElement;
      if (focused instanceof HTMLElement) focused.blur();
    }
    this.render();
  }

  private setMode(mode: Mode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    try {
      sessionStorage.setItem('lastword:mode', mode);
    } catch {
      // Not remembered across reloads, nothing else is lost.
    }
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
    if (root.getAttribute('data-lw-mode') === cursor) return;
    if (cursor === null) root.removeAttribute('data-lw-mode');
    else if (this.session.settledFor(root)) root.setAttribute('data-lw-mode', cursor);
  }

  // ---- Pointing ----

  private targetAt(x: number, y: number): Target | null {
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
    // The padding of a button or heading still means its text.
    const texts = textNodesIn(element).filter((node) => !cloneOf(node));
    if (texts.length === 1 || directTextNodes(element).length) {
      const node = directTextNodes(element)[0] ?? texts[0];
      const block = blockFor(node);
      if (block && block !== document.body) return { block, node };
    }
    const block = element.closest<HTMLElement>(`[${STAMP_ATTR}]`);
    if (!block || block === document.body || block === document.documentElement) return null;
    return { block, node: null };
  }

  private isText(target: Target): boolean {
    return !!target.node || target.block.hasAttribute(CLONE_ATTR);
  }

  private onMove(event: MouseEvent): void {
    this.pointer = { x: event.clientX, y: event.clientY };
    if (!this.on) return;
    if (inUi(event.target as Node) || this.session.active?.clone.contains(event.target as Node)) {
      this.setHover(null);
      return;
    }
    this.setHover(this.targetAt(event.clientX, event.clientY));
  }

  /** After a scroll the pointer is over something else, though it did not move and no event says so. */
  private hoverAgain(): void {
    if (!this.on || !this.pointer) return;
    const { x, y } = this.pointer;
    const under = document.elementFromPoint(x, y);
    if (!under || inUi(under) || this.session.active?.clone.contains(under)) this.setHover(null);
    else this.setHover(this.targetAt(x, y));
  }

  /**
   * Whether something that stays put while the page scrolls, such as a header
   * that sticks or a dialog's backdrop, lies over a point of an element.
   */
  private covered(anchor: Element, x: number, y: number): boolean {
    if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) return false;
    const top = document.elementsFromPoint(x, y).find((element) => !inUi(element));
    if (!top || top === anchor || top.contains(anchor) || anchor.contains(top)) return false;
    for (let element: Element | null = top; element && !element.contains(anchor); element = element.parentElement) {
      const position = getComputedStyle(element).position;
      if (position === 'fixed' || position === 'sticky') return true;
    }
    return false;
  }

  private setHover(found: Target | null): void {
    // Retyping is for text. Anything can carry a note.
    const target = found && this.mode === 'edit' && !this.isText(found) ? null : found;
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
      // A popover left open from a marker closes when the person goes back to the page.
      if (this.pop) {
        this.pop.leave?.();
        this.closePopover();
        this.render();
      }
      return;
    }
    const active = this.session.active;
    if (active?.clone.contains(event.target as Node)) {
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
    const target = this.targetAt(event.clientX, event.clientY);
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
    const typing = !!this.session.active?.clone.contains(event.target as Node);
    if (cancelsDefault(event.type, typing)) event.preventDefault();
  }

  /** Starts retyping what was clicked, or picks it when it is data that cannot be retyped. */
  private async activate(target: Target, point?: { x: number; y: number }): Promise<void> {
    const turn = ++this.clicks;
    const { block, node } = target;
    if (!this.isText(target)) {
      this.render();
      return;
    }
    if (this.session.busy(block)) {
      this.toast('The agent is working on this. You can change it again once it has landed.');
      this.render();
      return;
    }
    if (node && (await this.session.isAllData(block))) {
      if (turn !== this.clicks) return;
      this.selected = block;
      this.focusText = node;
      this.render();
      return;
    }
    if (turn !== this.clicks) return;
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
    // Whether this keyboard types with the key that shows and hides the editor: a letter, or an accent for the next one.
    const typesWithL = event.key === 'Dead' || /^\p{L}$/u.test(event.key.replace(/^l$/i, ''));
    if (inUi(event.target as Node)) {
      // A button of the editor's that has the focus does not take the mode keys away. A field of its does: there they type.
      const from = event.composedPath()[0];
      const field = from instanceof HTMLElement && (from.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(from.tagName));
      const alt = event.altKey && !event.metaKey && !event.ctrlKey;
      const mode = alt && (event.code === 'KeyE' || event.code === 'KeyN' || event.code === 'KeyL');
      // The key that hides everything works in a field too, since that is where the caret is left after a message:
      // unless this keyboard types with it.
      const hides = alt && event.code === 'KeyL' && !typesWithL;
      if ((field && !hides) || !mode) return;
    }
    const typingElsewhere =
      event.target instanceof HTMLElement &&
      !cloneOf(event.target) &&
      (event.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName));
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
      const waits = this.open && this.changes().some((edit) => edit.status === 'pending');
      if (waits && mod && event.key === 'Enter' && !typingElsewhere) {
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
    if (event.key !== 'Escape') {
      // A button of the editor's that has the focus still lets the arrow keys step through what a popover shows.
      // Enter and Space are left to the button.
      const from = event.composedPath()[0];
      const field = from instanceof HTMLElement && (from.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(from.tagName));
      if (!field && event.key !== 'Enter' && event.key !== ' ' && this.pop?.key?.(event)) event.preventDefault();
      return;
    }
    event.preventDefault();
    if (this.pickerOpen) {
      // Back to the button the menu came from, which keeps the keyboard.
      this.pickerOpen = false;
      this.pickerFocus = 'choice';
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
    const text = (event.clipboardData?.getData('text/plain') ?? '').replace(/\s*\n\s*/g, ' ');
    if (text) typeInto(copy, text);
  }

  /** The copy that is being typed into, when an event happens in it. */
  private typedIn(event: Event): HTMLElement | null {
    const copy = this.session.active?.clone;
    return copy?.contains(event.target as Node) ? copy : null;
  }

  private onDrop(event: DragEvent): void {
    if (this.on && !inUi(event.target as Node)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  /** Moves on to the next or previous text on the page. */
  private step(direction: 1 | -1): void {
    const current = this.session.active?.block;
    this.session.commit();
    const blocks: HTMLElement[] = [];
    for (const node of textNodesIn(document.body)) {
      if (inUi(node) || cloneOf(node) || !node.parentElement?.getClientRects().length) continue;
      const block = blockFor(node);
      if (block && !blocks.includes(block)) blocks.push(block);
    }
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

  /** Whether anything is there to take what is sent. */
  private agentThere(): boolean {
    const agent = this.session.state.agent;
    return agent.waiting || agent.connected || !!(agent.own?.enabled && agent.own.available !== false);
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
    try {
      localStorage.setItem('lastword:live', on ? '1' : '0');
    } catch {
      // Not remembered, nothing else is lost.
    }
    this.held.clear();
    this.render();
  }

  /** Writes to the agent about the page as a whole. */
  private sendMessage(): void {
    const text = this.message.value.trim();
    if (!text) return;
    this.message.value = '';
    this.fitMessage();
    // The answer is worth watching come in.
    this.tab = 'agent';
    this.panelOpen = true;
    const id = this.session.setNote(null, text);
    void this.session.send([id]).then(() => this.render());
    this.render();
  }

  /** Lets the box for writing to the agent grow with what is written, and shows whether there is something to send. */
  private fitMessage(): void {
    const field = this.message;
    field.style.height = 'auto';
    field.style.height = `${Math.min(Math.max(field.scrollHeight, 38), 120)}px`;
    this.plane.classList.toggle('ready', !!field.value.trim());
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
    this.loop();
  }

  private closePopover(): void {
    const pop = this.pop;
    if (!pop) return;
    this.pop = null;
    // A card that goes while its button is held takes what it showed with it. Whoever closed it draws next.
    this.peeking?.end(false);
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
   * Shows everything changed or noted on one element next to it, or above the
   * bar when it is not on the page right now.
   */
  private openItems(ids: string[], element: Element | null, rect: () => DOMRect | null): void {
    /** The place to answer each note, kept from one drawing of the card to the next: what is typed there stays. */
    const answers = new Map<string, HTMLElement>();
    const answerTo = (id: string): HTMLElement => {
      const kept = answers.get(id);
      if (kept) return kept;
      const field = h('textarea', { rows: 1, 'aria-label': 'Answer to the agent' });
      field.value = this.drafts.get(id) ?? '';
      const go = (): void => {
        const text = field.value.trim();
        const edit = this.session.edit(id);
        if (!text || !edit || !answered(edit)) return;
        field.value = '';
        this.drafts.delete(id);
        fit();
        void this.session.follow(id, text);
        this.render();
      };
      const plane = h('button', { class: 'plane', type: 'button', title: 'Send to the agent (↵)', 'aria-label': 'Send to the agent', onclick: go }, glyph('send'));
      const fit = (): void => {
        field.style.height = 'auto';
        field.style.height = `${Math.min(Math.max(field.scrollHeight, 30), 110)}px`;
        plane.classList.toggle('ready', !!field.value.trim());
      };
      field.addEventListener('input', () => {
        if (field.value) this.drafts.set(id, field.value);
        else this.drafts.delete(id);
        fit();
      });
      field.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
        event.preventDefault();
        go();
      });
      const box = h('div', { class: 'answer' }, field, plane);
      answers.set(id, box);
      // Measured once it is on the page.
      requestAnimationFrame(fit);
      return box;
    };

    const build = (): Child[] | null => {
      const edits = ids.map((id) => this.session.edit(id)).filter((edit): edit is Edit => !!edit);
      if (!edits.length) return null;
      const agent = this.session.state.agent;
      const items = h('div', { class: 'items' });
      for (const edit of edits) {
        const item = h(
          'div',
          { class: 'item', 'data-tone': edit.status },
          h(
            'div',
            { class: 'head' },
            edit.status === 'working' || edit.status === 'applied' ? h('span', { class: 'spinner' }) : glyph(edit.kind === 'note' ? 'note' : 'pencil'),
            edit.kind === 'note' ? 'Note' : 'Text',
            h('span', { class: 'state' }, `· ${statusLine(edit, agent)}`),
          ),
        );
        const turnedDown = (): HTMLElement => h('div', { class: 'turn' }, 'You rejected the change.');
        if (edit.kind === 'note') {
          if (edit.quote) item.append(h('div', { class: 'quote' }, `“${clip(edit.quote, 160)}”`));
          // A note is a conversation: what was said before, oldest first, then what is asked now.
          for (const turn of edit.thread ?? []) {
            if (turn.by === 'agent') item.append(h('div', { class: 'reply was' }, h('span', { class: 'cap' }, 'Agent'), turn.text));
            else item.append(turn.undo ? turnedDown() : h('div', { class: 'compare was' }, turn.text));
          }
          item.append(edit.undo ? turnedDown() : h('div', { class: 'compare' }, edit.note ?? ''));
        } else {
          const wordings = wordDiff(normalize(edit.before), normalize(edit.after));
          item.append(
            h('div', { class: 'compare' }, h('span', { class: 'cap' }, 'Before'), ...marked(wordings.before, 'del')),
            h('div', { class: 'compare' }, h('span', { class: 'cap' }, 'After'), ...marked(wordings.after, 'ins')),
          );
        }

        const failed = edit.status === 'failed' || edit.status === 'mismatch';
        if (edit.result && !failed) item.append(h('div', { class: 'reply' }, h('span', { class: 'cap' }, 'Agent'), edit.result));
        const meta = h('div', { class: 'meta' });
        const places = this.session.places(edit);
        if (places > 1) meta.append(h('span', { class: 'warn' }, `Changes ${places} places on this page. They share one source.`));
        // Why the dev server left a retyped text to the agent, once it has. Before that, where the words are written.
        const why = agentWhy(edit);
        if (why) meta.append(h('span', { class: 'why' }, why));
        else if (edit.resolution?.kind === 'ambiguous') {
          meta.append(h('span', null, `These words are written in ${edit.resolution.candidates.length} places. The agent picks the one this page uses.`));
        }
        if (edit.result && failed) meta.append(h('span', { class: 'error' }, edit.result));
        if (edit.reverts) meta.append(h('span', null, 'This puts the earlier text back.'));

        const actions = h('div', { class: 'actions' });
        const titled = (made: HTMLButtonElement, title: string): HTMLButtonElement => {
          made.title = title;
          return made;
        };
        const discard = button('Discard', () => this.session.discard(edit.id), 'danger');
        const reload = (): HTMLButtonElement => button('Reload the page', () => location.reload());
        /** How it was, shown while a button is held. Looked up at the press: the card may have been drawn a while ago. */
        let peek: HTMLButtonElement | null = null;
        if (edit.kind === 'text' && !failed && this.session.canPeek(edit)) {
          // The old words go back into the page's own text for the moment, wherever it shows the new ones.
          peek = this.holdToSee(() => {
            const now = this.session.edit(edit.id);
            return now && this.session.showWas(now) ? () => this.session.showWas(null) : null;
          });
        }
        if (edit.status === 'pending') {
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
            this.pictureFor(was.look);
            // The page may have put another element in its place since the card was drawn.
            peek = this.holdToSee(() => {
              const now = this.session.edit(edit.id);
              const picture = now ? this.session.pictureOf(now) : null;
              if (!picture || !this.showBefore(picture)) return null;
              return () => this.showBefore(null);
            });
          } else if (was?.state === 'same' && edit.status === 'landed') {
            meta.append(h('span', null, 'This looks the same as when the note was sent. The page may not have the new code yet.'));
            actions.append(reload());
          }
          actions.append(h('span', { class: 'grow' }));
          if (putBack) {
            actions.append(titled(button('Clear', () => this.session.dismiss([edit.id])), 'Take the note off the page'));
          } else {
            if (!edit.undo) {
              actions.append(
                titled(
                  button('Reject', () => void this.session.reject(edit.id), 'danger', [glyph('undo')]),
                  'The agent puts the code back as it was before this note',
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
        if (answered(edit)) {
          const asks = edit.status === 'failed' ? 'Answer the agent…' : edit.undo ? 'Ask for it another way…' : 'Not there yet? Say what to change…';
          item.append(h('div', { class: 'slot', 'data-answer': edit.id, 'data-asks': asks }));
        }
        if (actions.childNodes.length) item.append(actions);
        items.append(item);
      }

      const nodes: Child[] = [items];
      const placed = edits.find((edit) => this.session.placeOf(edit));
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
        (box.firstElementChild as HTMLTextAreaElement).placeholder = slot.dataset.asks ?? '';
        slot.replaceWith(box);
      }
      // Taken out and put back, a box loses the keyboard.
      if (typing instanceof HTMLTextAreaElement && typing.isConnected) typing.focus({ preventScroll: true });
      const next = this.popover.querySelector('.items');
      // A conversation is read from its end, and stays there while it grows.
      if (next) next.scrollTop = (first && ids.length === 1) || atEnd ? next.scrollHeight : top;
    };

    const first = build();
    if (!first) return;
    this.openPopover(
      {
        kind: 'items',
        element,
        rect,
        update: () => {
          const next = build();
          if (next) draw(next);
          else this.closePopover();
        },
        close: () => {
          this.session.tryOn(null);
          this.showBefore(null);
          // An answer that was begun is kept for as long as its note is.
          for (const id of ids) if (!this.session.edit(id)) this.drafts.delete(id);
        },
      },
      'popover',
    );
    draw(first);
  }

  /**
   * Lays the picture of how an element looked before the agent's change over that element, which is
   * not drawn meanwhile. Null takes the picture away. Nothing of the page is moved or replaced for it.
   * Returns whether the picture is shown.
   */
  private showBefore(was: Pick<Before, 'look' | 'block'> | null): boolean {
    if (this.looking) {
      this.looking.removeAttribute(VEILED_ATTR);
      this.looking = null;
      this.lookBox.replaceChildren();
      this.lookPin.show(false);
    }
    if (!was?.block.isConnected) return false;
    const box = was.block.getBoundingClientRect();
    if (!box.width || !box.height) return false;
    const picture = this.pictureFor(was.look);
    picture.style.backgroundColor = groundOf(was.block);
    this.lookBox.replaceChildren(picture);
    was.block.setAttribute(VEILED_ATTR, '');
    this.looking = was.block;
    this.pins.place(this.lookPin, was.block, box.left, box.top);
    return true;
  }

  /** The element that shows a picture. Made once, so that showing it again takes no time. */
  private pictureFor(look: Look): HTMLElement {
    let made = this.pictures.get(look);
    if (!made) this.pictures.set(look, (made = lookElement(look)));
    return made;
  }

  /**
   * "Hold to see before": held, not switched, so that the page is never left showing what is no longer
   * there. It is held with the mouse, or with Space or Enter while it has the keyboard. `show` puts how it
   * was on the page and returns what puts it back, or null when there is nothing to show.
   */
  private holdToSee(show: () => (() => void) | null): HTMLButtonElement {
    const peek = button('Hold to see before', () => undefined, '', [glyph('eye')]);
    peek.addEventListener('mousedown', (event) => {
      if (event.button === 0) this.peek(peek, show, 'mouse');
    });
    peek.addEventListener('keydown', (event) => {
      if ((event.key !== ' ' && event.key !== 'Enter') || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
      // Pressing it does nothing by itself: what it does lasts for as long as the key is down.
      event.preventDefault();
      this.peek(peek, show, event.key);
    });
    return peek;
  }

  /**
   * Shows how it was for as long as a button is held, `by` the mouse or a key. Meanwhile the editor holds
   * still: nothing it drew is drawn again or put somewhere else, the card stays where it is and makes way
   * for the page under it but for the button, and the rest of what it drew on the page steps back. What
   * the old words or the picture take up, more room or less, moves nothing of the editor's. Letting go
   * anywhere ends it, as do the window losing the focus, the key's button losing the keyboard, and anything
   * that closes the card.
   */
  private peek(held: HTMLButtonElement, show: () => (() => void) | null, by: string): void {
    if (this.peeking) return;
    const undo = show();
    if (!undo) return;
    // Where the card is now is where it stays, whatever the page does under it: it no longer follows its element.
    const at = this.popover.getBoundingClientRect();
    if (this.popPin.shown) this.popPin.free(at.left, at.top);
    this.popover.classList.add('peeking');
    held.classList.add('held');
    this.host.setAttribute(PEEK_ATTR, '');
    const capture = true;
    const end = (redraw = true): void => {
      if (this.peeking !== peeking) return;
      this.peeking = null;
      window.removeEventListener('mouseup', release, capture);
      window.removeEventListener('pointercancel', release, capture);
      window.removeEventListener('pointermove', moved, capture);
      window.removeEventListener('keyup', up, capture);
      window.removeEventListener('blur', release);
      held.removeEventListener('blur', release);
      undo();
      held.classList.remove('held');
      this.popover.classList.remove('peeking');
      this.host.removeAttribute(PEEK_ATTR);
      // What changed meanwhile is drawn now, and everything goes to its place again.
      if (redraw) this.render();
    };
    const release = (): void => end();
    // A release outside the window may never be heard of: a pointer that moves with no button down was let go.
    const moved = (event: PointerEvent): void => {
      if (!(event.buttons & 1)) end();
    };
    const up = (event: KeyboardEvent): void => {
      if (event.key === by) end();
    };
    const peeking = { end };
    this.peeking = peeking;
    if (by === 'mouse') {
      window.addEventListener('mouseup', release, capture);
      window.addEventListener('pointercancel', release, capture);
      window.addEventListener('pointermove', moved, capture);
    } else {
      window.addEventListener('keyup', up, capture);
      held.addEventListener('blur', release);
    }
    window.addEventListener('blur', release);
  }

  /** Writes a note for the agent, pinned to an element. `quote` holds the words the person had selected. */
  private openNote(block: HTMLElement, existing?: Edit, quote?: string): void {
    const input = h('textarea', { placeholder: 'What should change here?', rows: 2, 'aria-label': 'Note for the agent' });
    input.value = existing?.note ?? '';
    const fit = (): void => {
      input.style.height = 'auto';
      input.style.height = `${Math.min(Math.max(input.scrollHeight, 60), 180)}px`;
    };
    input.addEventListener('input', fit);
    let done = false;
    const save = (sendNow: boolean): void => {
      if (done) return;
      done = true;
      const note = input.value.trim();
      this.closePopover();
      if (!note || (existing && note === existing.note)) {
        this.render();
        return;
      }
      const id = this.session.setNote(block, note, existing?.id, quote);
      this.selected = null;
      if (sendNow) void this.send([id]);
      this.render();
    };
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
      event.preventDefault();
      save(this.live || event.metaKey || event.ctrlKey);
    });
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
        rect: () => (block.isConnected ? rectOf(block) : null),
        wide: this.fillsLine(block),
        // A note that was written is kept when the person clicks on.
        leave: () => save(false),
      },
      'sheet note',
      h(
        'div',
        { class: 'card' },
        said ? h('div', { class: 'quote' }, `“${clip(said, 160)}”`) : null,
        input,
        h(
          'div',
          { class: 'under' },
          button('Cancel', () => {
            done = true;
            this.closePopover();
            this.render();
          }, 'quiet'),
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
    const whole = this.fillsLine(parent) && textNodesIn(parent).filter((other) => normalize(other.data)).length === 1;
    let count = kept ? Math.min(most, Math.max(fewest, kept.count)) : this.wordingCount;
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
        row.replaceChildren(previous, where, next, h('span', { class: 'grow' }), useIt);
        return;
      }
      this.session.tryOn(null);
      const waiting = !found || found.status === 'waiting' || found.status === 'working';
      const taker = found?.status === 'working' || agent.waiting || !!(agent.own?.enabled && agent.own.available !== false);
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
    const use = (): void => {
      const list = options();
      const chosen = index > 0 ? list[index - 1] : undefined;
      if (chosen === undefined) return;
      if (node.isConnected) this.session.applySuggestion(node, chosen);
      // One was picked: the others are done with.
      if (requestId) this.session.cancelVariations(requestId);
      this.closePopover();
      this.render();
    };
    const turnDown = (): void => {
      if (requestId) this.session.cancelVariations(requestId);
      this.closePopover();
      this.render();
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
      void this.session.requestVariations(asked).catch(() => this.toast('Could not reach the dev server.'));
    };
    const setCount = (to: number): void => {
      count = Math.min(most, Math.max(fewest, to));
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
      line('x', 'Keep the original', turnDown),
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
    const card = this.dockAt() === 'middle' ? (this.open ? this.dock : this.launcher).getBoundingClientRect() : null;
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
    if (this.selected && !this.selected.isConnected) this.selected = null;
    if (this.focusText && !this.focusText.isConnected) this.focusText = null;
    if (this.pressed || this.peeking) {
      this.stale = true;
    } else {
      this.renderLauncher();
      this.renderRail();
      this.renderDock();
      this.renderSheet();
      this.renderMarkers();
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

  /** What the agent is doing, in a few words. */
  /** How the agent is, and fewer words for it, for where there is no room for the whole: a file by its name alone. */
  private agentStatus(): { state: 'off' | 'ready' | 'idle' | 'busy'; label: string; short?: string } {
    const { agent, activity, edits } = this.session.state;
    const own = agent.own;
    if (!this.session.online) return { state: 'off', label: 'Dev server unreachable', short: 'Offline' };
    if (own?.running) {
      const last = [...activity].reverse().find((line) => line.kind === 'step' || line.kind === 'start');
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
    const size = 34;
    const margin = 14;
    const spot = this.dockAt();
    // In the right corner the button keeps to the right edge, elsewhere to the left one.
    const fromRight = spot === 'right';
    let at = spot === 'middle' ? Math.round((document.documentElement.clientWidth - size) / 2) : margin;
    for (let tries = 0; tries < 3; tries++) {
      const x = fromRight ? window.innerWidth - at - size / 2 : at + size / 2;
      const other = floatingAt(x, window.innerHeight - margin - size / 2, this.host);
      if (!other) break;
      at = Math.round(fromRight ? window.innerWidth - other.left + 8 : other.right + 8);
    }
    const place = `${spot} ${at}`;
    if (place === this.launcherAt) return;
    this.launcherAt = place;
    this.launcher.style.right = fromRight ? `${at}px` : 'auto';
    this.launcher.style.left = fromRight ? '' : `${at}px`;
  }

  /** The button that is left while the editor is hidden. It says when something waits, is being done, or went wrong. */
  private renderLauncher(): void {
    const edits = this.changes();
    const count = (...statuses: Edit['status'][]): number => edits.filter((edit) => statuses.includes(edit.status)).length;
    const waiting = count('pending') + edits.filter(toDecide).length + this.session.state.variations.filter((request) => request.status === 'done').length;
    const bad = count('failed', 'mismatch');
    const busy = this.agentStatus().state === 'busy' || count('sent', 'working', 'applied') > 0;
    if (!this.changed('launcher', this.open, waiting, bad, busy)) return;
    this.launcher.className = `launcher ${this.open ? '' : 'on'} ${bad ? 'bad' : ''}`;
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

  /** The tools. One is always on: the first leaves the page to be used as it is. */
  private renderRail(): void {
    this.rail.classList.toggle('off', !this.open);
    if (!this.changed('rail', this.mode)) return;
    const pick = (mode: Mode, name: string, label: string, keys: string): HTMLButtonElement =>
      h(
        'button',
        {
          class: `tool ${this.mode === mode ? 'on' : ''}`,
          type: 'button',
          'data-mode': mode,
          'data-tip': label,
          'data-keys': keys,
          'aria-label': `${label} (${keys})`,
          'aria-pressed': String(this.mode === mode),
          onmousedown: keepCaret,
          onclick: () => this.setMode(mode),
        },
        glyph(name),
      );
    this.rail.replaceChildren(
      h('div', {
        class: 'grip',
        title: 'Drag to move the tools. Double-click to put them back',
        onmousedown: keepCaret,
        ondblclick: () => this.moveRail(null),
      }),
      pick('off', 'pointer', 'Use the page', 'Esc'),
      pick('edit', 'type', 'Edit text', `${ALT}E`),
      pick('note', 'note', 'Note', `${ALT}N`),
    );
  }

  /**
   * One button for the model and how hard it thinks, and the menu it opens, with a column for each.
   * The menu stays open while both are picked, and goes on Escape or a press anywhere else.
   */
  private picker(model: string, effort: string): HTMLElement {
    const name = (all: [string, string][], value: string): string => all.find(([known]) => known === value)?.[1] ?? value;
    const column = (title: string, key: 'model' | 'effort', all: [string, string][], now: string): HTMLElement => {
      // A project may ask for one that is not on the list: it is listed too.
      const listed = all.some(([value]) => value === now) ? all : [...all, [now, now] as [string, string]];
      return h(
        'div',
        { class: 'column', role: 'group', 'aria-label': title },
        h('div', { class: 'title' }, title),
        ...listed.map(([value, label]) =>
          h(
            'button',
            {
              class: value === now ? 'on' : '',
              type: 'button',
              role: 'menuitemradio',
              'aria-checked': String(value === now),
              'data-line': `${key}:${value}`,
              onclick: () => {
                this.pickerFocus = `${key}:${value}`;
                this.session.setAgent({ [key]: value });
              },
            },
            h('span', null, label),
            value === now ? glyph('check') : null,
          ),
        ),
      );
    };
    const says = model ? name(MODELS, model) : effort ? 'Default model' : 'Default';
    const level = effort ? name(EFFORTS, effort) : '';
    const choice = h(
      'button',
      {
        class: `choice ${this.pickerOpen ? 'on' : ''}`,
        type: 'button',
        'data-line': 'choice',
        'aria-haspopup': 'menu',
        'aria-expanded': String(this.pickerOpen),
        'aria-label': `Model: ${says}. Effort: ${level || 'Default'}`,
        title: 'The model Claude Code is asked for, and how hard it thinks',
        onclick: () => {
          this.pickerOpen = !this.pickerOpen;
          this.pickerFocus = this.pickerOpen ? `model:${model}` : 'choice';
          this.render();
        },
      },
      h('span', { class: 'model' }, says),
      level ? h('span', { class: 'effort' }, level) : null,
      glyph('down'),
    );
    const fresh = this.pickerOpen && !this.pickerDrawn;
    this.pickerDrawn = this.pickerOpen;
    if (!this.pickerOpen) return h('span', { class: 'picker' }, choice);
    const menu = h('div', { class: `surface menu ${fresh ? 'fresh' : ''}`, role: 'menu', 'aria-label': 'Model and effort' }, column('Model', 'model', MODELS, model), column('Effort', 'effort', EFFORTS, effort));
    // The arrow keys step through a column and across to the other one.
    menu.addEventListener('keydown', (event) => {
      const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
      const across = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
      const from = event.target instanceof HTMLElement ? event.target.closest('button') : null;
      if (!from || (!step && !across)) return;
      event.preventDefault();
      const lines = [...(from.parentElement as HTMLElement).querySelectorAll('button')];
      const index = lines.indexOf(from);
      if (step) {
        lines[(index + step + lines.length) % lines.length]?.focus();
        return;
      }
      const other = [...menu.querySelectorAll('.column')].find((one) => one !== from.parentElement);
      const there = [...(other?.querySelectorAll('button') ?? [])];
      (there[Math.min(index, there.length - 1)] as HTMLElement | undefined)?.focus();
    });
    return h('span', { class: 'picker' }, choice, menu);
  }

  /** A press anywhere but in the menu for the model and the effort closes it. */
  private leavePicker(event: Event): void {
    if (!this.pickerOpen) return;
    if (event.composedPath().some((node) => node instanceof HTMLElement && node.classList.contains('picker'))) return;
    this.pickerOpen = false;
    this.render();
  }

  // ---- Moving the tools ----

  /**
   * A press on the tools that moves is a drag: the tools follow the pointer, and when they are let go
   * they settle at the nearer side edge, as far down as they were dropped. A press that stays put is a
   * press on a tool, as before. Nothing is cancelled, so the click still comes.
   */
  private onRailDown(event: PointerEvent): void {
    if (event.button !== 0 || this.railDrag) return;
    for (const running of this.rail.getAnimations()) running.cancel();
    const box = this.rail.getBoundingClientRect();
    const start = { x: event.clientX, y: event.clientY };
    const drag = { moved: false };
    this.railDrag = drag;
    const capture = true;
    const move = (now: PointerEvent): void => {
      const dx = now.clientX - start.x;
      const dy = now.clientY - start.y;
      if (!drag.moved) {
        if (Math.hypot(dx, dy) < 5) return;
        drag.moved = true;
        this.rail.classList.add('dragging');
      }
      // Never out of the window, where it could not be taken hold of again.
      const within = (value: number, most: number): number => Math.min(Math.max(value, 4), Math.max(4, most));
      const left = within(box.left + dx, document.documentElement.clientWidth - box.width - 4);
      const top = within(box.top + dy, window.innerHeight - box.height - 4);
      this.rail.style.transform = `translate(${left - box.left}px, ${top - box.top}px)`;
    };
    const end = (): void => {
      window.removeEventListener('pointermove', move, capture);
      window.removeEventListener('pointerup', end, capture);
      window.removeEventListener('pointercancel', end, capture);
      this.railDrag = null;
      if (!drag.moved) return;
      // The click comes right after the release, in the same turn.
      this.railDragged = true;
      window.setTimeout(() => (this.railDragged = false), 0);
      const dropped = this.rail.getBoundingClientRect();
      const side = dropped.left + dropped.width / 2 < document.documentElement.clientWidth / 2 ? 'left' : 'right';
      this.moveRail({ side, at: (dropped.top + dropped.height / 2) / window.innerHeight });
    };
    window.addEventListener('pointermove', move, capture);
    window.addEventListener('pointerup', end, capture);
    window.addEventListener('pointercancel', end, capture);
  }

  /** Puts the tools where the person wants them, or back where they start, and remembers it in this browser. */
  private moveRail(spot: RailSpot | null): void {
    this.railSpot = spot && { side: spot.side, at: Math.min(Math.max(spot.at, 0), 1) };
    try {
      if (this.railSpot) localStorage.setItem('lastword:tools', JSON.stringify(this.railSpot));
      else localStorage.removeItem('lastword:tools');
    } catch {
      // Not remembered across reloads, nothing else is lost.
    }
    // They glide to their place from where they are seen now, whichever edge that place is at.
    const from = this.rail.getBoundingClientRect();
    this.rail.classList.add('dragging');
    this.rail.style.transform = '';
    this.railTop = NaN;
    this.placeRail(this.railParts);
    const to = this.rail.getBoundingClientRect();
    this.rail.classList.remove('dragging');
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (calm || (from.left === to.left && from.top === to.top)) return;
    this.rail.animate([{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)` }, { transform: 'none' }], {
      duration: 220,
      easing: 'cubic-bezier(.2, .9, .3, 1)',
    });
  }

  // ---- Moving the agent's card ----

  /** Whether this window is wide enough for the agent's card to have three places, and so to be moved. */
  private roomForThree(): boolean {
    return document.documentElement.clientWidth >= ROOM_FOR_THREE;
  }

  /** Where the agent's card is in this window: where the person put it, or the right corner when there is no other place. */
  private dockAt(): DockSpot {
    return this.roomForThree() ? this.dockSpot : 'right';
  }

  /** Puts the agent's card at its place on the bottom edge, and says whether it can be moved from there. */
  private placeDock(): void {
    const at = this.dockAt();
    if (this.dock.dataset.at !== at) this.dock.dataset.at = at;
    const moves = this.roomForThree();
    this.dock.toggleAttribute('data-moves', moves);
    this.head.title = moves ? 'Drag to move the card along the bottom of the window' : '';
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

  /**
   * A press on the head of the agent's card that moves is a drag: the card follows the pointer along the bottom
   * edge, and when it is let go it settles at the nearest of its three places there, the left corner, the middle
   * or the right corner. A press that stays put is the click it was. Nothing is cancelled, so the click still comes.
   */
  private onDockDown(event: PointerEvent): void {
    if (event.button !== 0 || this.dockDrag || !this.roomForThree()) return;
    for (const running of this.dock.getAnimations()) running.cancel();
    const box = this.dock.getBoundingClientRect();
    const start = { x: event.clientX, y: event.clientY };
    const drag = { moved: false };
    this.dockDrag = drag;
    const capture = true;
    const move = (now: PointerEvent): void => {
      const dx = now.clientX - start.x;
      if (!drag.moved) {
        if (Math.hypot(dx, now.clientY - start.y) < 5) return;
        drag.moved = true;
        this.dock.classList.add('dragging');
      }
      // Along the bottom edge, never out of the window.
      const left = Math.min(Math.max(box.left + dx, 4), Math.max(4, document.documentElement.clientWidth - box.width - 4));
      this.dock.style.transform = `translateX(${Math.round(left - box.left)}px)`;
    };
    const end = (): void => {
      window.removeEventListener('pointermove', move, capture);
      window.removeEventListener('pointerup', end, capture);
      window.removeEventListener('pointercancel', end, capture);
      this.dockDrag = null;
      if (!drag.moved) return;
      // The click comes right after the release, in the same turn.
      this.dockDragged = true;
      window.setTimeout(() => (this.dockDragged = false), 0);
      this.dock.classList.remove('dragging');
      const dropped = this.dock.getBoundingClientRect();
      this.dock.style.transform = '';
      // Hidden in the middle of the drag: it stays where it was.
      if (!this.open || !dropped.width) return;
      // Each place is measured as the styles put it, and the one whose middle is nearest wins.
      const middle = dropped.left + dropped.width / 2;
      const away = (spot: DockSpot): number => {
        this.dock.dataset.at = spot;
        const rect = this.dock.getBoundingClientRect();
        return Math.abs(rect.left + rect.width / 2 - middle);
      };
      const spots: DockSpot[] = ['left', 'middle', 'right'];
      const distances = spots.map(away);
      this.moveDock(spots[distances.indexOf(Math.min(...distances))] as DockSpot, dropped);
    };
    window.addEventListener('pointermove', move, capture);
    window.addEventListener('pointerup', end, capture);
    window.addEventListener('pointercancel', end, capture);
  }

  /** Puts the agent's card at one of its places, gliding there from where it was let go, and remembers it in this browser. */
  private moveDock(spot: DockSpot, from: DOMRect): void {
    this.dockSpot = spot;
    try {
      if (spot === 'right') localStorage.removeItem('lastword:card');
      else localStorage.setItem('lastword:card', spot);
    } catch {
      // Not remembered across reloads, nothing else is lost.
    }
    this.placeDock();
    // The tools take the room the card left, or make room for it.
    this.loop();
    const to = this.dock.getBoundingClientRect();
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (calm || from.left === to.left) return;
    this.dock.animate([{ transform: `translateX(${from.left - to.left}px)` }, { transform: 'none' }], {
      duration: 220,
      easing: 'cubic-bezier(.2, .9, .3, 1)',
    });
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
    const edits = this.changes();
    const count = (...statuses: Edit['status'][]): number => edits.filter((edit) => statuses.includes(edit.status)).length;
    const pending = count('pending');
    const waiting = count('sent');
    const moving = count('working', 'applied');
    const bad = count('failed', 'mismatch');
    const status = this.agentStatus();
    const own = this.session.state.agent.own;
    const toPick = this.session.state.variations.filter((request) => request.status === 'done').length;
    // What an agent made of a note waits for the person like a wording that is there to pick.
    const decide = edits.filter(toDecide).length;
    // When all that is left is what has landed, the card's first line has the one button that clears it.
    const clears = !!edits.length && !(bad || pending || waiting || moving || toPick || decide);
    this.placeDock();
    this.dock.classList.toggle('on', this.open);
    this.dock.classList.toggle('open', this.panelOpen);

    if (this.changed('head', pending, waiting, moving, bad, edits.length, toPick, decide, status, this.panelOpen, this.tab, own?.running)) {
      // The changes come first: what went wrong, what waits for the person, what is on its way.
      const parts = [
        { count: bad, text: `${bad} could not be done` },
        { count: pending, text: `${pending} to send` },
        { count: waiting, text: `${waiting} waiting` },
        { count: moving, text: `${moving} with the agent` },
        { count: toPick, text: `${toPick} to pick` },
        { count: decide, text: `${decide} to decide` },
      ].filter((part) => part.count);
      const done = (edit: Edit): boolean => edit.status === 'landed' && !toDecide(edit);
      const landed = edits.filter(done).length;
      // Asked at the press, not when the button was drawn: the list may have changed under the same count.
      const clear = (): void => this.session.dismiss(this.changes().filter(done).map((edit) => edit.id));
      const tone = bad ? 'failed' : moving || waiting ? 'working' : pending || toPick || decide ? 'pending' : landed ? 'landed' : 'none';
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

    const picks = !!own?.enabled && own.available !== false;
    if (!picks) this.pickerOpen = this.pickerDrawn = false;
    if (this.changed('controls', this.live, picks, own?.model, own?.effort, this.pickerOpen)) {
      // Drawing these again replaces the button that has the keyboard: the one in its place gets it back.
      const focused = this.root.activeElement;
      const had = focused instanceof HTMLElement && this.controls.contains(focused) ? focused.dataset.line : undefined;
      this.pickerFocus ??= had ?? null;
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
            'data-explain': 'live',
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
    if (this.pickerFocus) {
      const line = [...this.controls.querySelectorAll<HTMLElement>('[data-line]')].find((one) => one.dataset.line === this.pickerFocus);
      line?.focus({ preventScroll: true });
      this.pickerFocus = null;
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
    const rows = edits.map((edit) => [edit.id, edit.status, edit.updatedAt, edit.page === page ? this.session.places(edit) : 1]);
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
        const places = path === page ? this.session.places(edit) : 1;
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
            own?.enabled && own.available !== false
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
      this.openItems(marker.ids, marker.key, () => this.markerRect(marker));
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
                this.wordingCount = Math.min(most, Math.max(fewest, to));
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

  /** One marker for each element that has something changed or noted on it. */
  /**
   * A marker on everything that waits, is on its way, or went wrong. One that has landed
   * says so for a moment and then goes, so the page is seen as it now is.
   */
  private renderMarkers(): void {
    const groups = new Map<Element, { nodes: (HTMLElement | Text)[]; edits: Edit[]; wordings: Wording[] }>();
    const groupOf = (key: Element): { nodes: (HTMLElement | Text)[]; edits: Edit[]; wordings: Wording[] } => {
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
      if (this.showsItems(key)) this.closePopover();
    }
    const agent = this.session.state.agent;
    for (const [key, group] of groups) {
      let marker = this.markers.get(key);
      if (!marker) {
        const pin = this.pins.create(4, true);
        const made: Marker = { key, pin, button: h('button', { class: 'marker', type: 'button' }), nodes: [], ids: [], wordings: [], sig: '' };
        made.button.addEventListener('click', () => {
          if (this.showsItems(key)) this.closePopover();
          else if (!made.ids.length && made.wordings.length) this.openWordings(made.wordings[0].node, made.wordings[0].request);
          else this.openItems(made.ids, key, () => this.markerRect(made));
          this.render();
        });
        pin.root.append(made.button);
        this.markers.set(key, (marker = made));
      }
      marker.nodes = group.nodes;
      marker.ids = group.edits.map((edit) => edit.id);
      marker.wordings = group.wordings;
      const asked = group.wordings.map((wording) => wording.request.status);
      // Wordings that are there wait for the person, like a change that was not sent yet.
      const askedTone = asked.includes('failed') ? 'failed' : asked.includes('done') ? 'pending' : 'working';
      const tone = group.edits.length ? toneOf(group.edits) : askedTone;
      const texts = group.edits.filter((edit) => edit.kind !== 'note').length;
      const notes = group.edits.length - texts;
      const open = this.showsItems(key);
      const sig = `${tone}|${texts}|${notes}|${open}|${asked.join()}`;
      if (sig === marker.sig) continue;
      marker.sig = sig;
      marker.button.className = `marker ${open ? 'open' : ''}`;
      marker.button.dataset.tone = tone;
      const what = [
        texts ? (texts === 1 ? 'a text change' : `${texts} text changes`) : '',
        notes ? (notes === 1 ? 'a note' : `${notes} notes`) : '',
        asked.length ? 'other wordings' : '',
      ].filter(Boolean).join(' and ');
      const state =
        group.edits.length === 1 && !asked.length
          ? statusLine(group.edits[0], agent) + (toDecide(group.edits[0]) ? '. Open it to go on, resolve or reject' : '')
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
        ]),
      );
    }
  }

  /** The part of the screen a marker's edits take up. */
  private markerRect(marker: Marker): DOMRect | null {
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const node of marker.nodes) {
      const rect = rectOf(node);
      if (!rect || (!rect.width && !rect.height)) continue;
      left = Math.min(left, rect.left);
      top = Math.min(top, rect.top);
      right = Math.max(right, rect.right);
      bottom = Math.max(bottom, rect.bottom);
    }
    return left === Infinity ? null : new DOMRect(left, top, right - left, bottom - top);
  }

  // ---- Placing things on screen ----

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

  /**
   * Whether something goes above what it belongs to. Decided when it first shows
   * and again whenever the page is at rest, never in the middle of a scroll:
   * until then it keeps its side and moves with its element.
   */
  private goesAbove(part: string, subject: unknown, decide: () => boolean): boolean {
    if (this.aboveFor[part] !== subject || this.above[part] === undefined || this.pins.settled) {
      this.aboveFor[part] = subject;
      this.above[part] = decide();
    }
    return !!this.above[part];
  }

  /**
   * Where a card that belongs to a part of the page goes: beside it when that part fills its line and
   * there is room, so that what stands above and below it can still be read; else under it or over it;
   * else next to it, on either side; and on it only when there is no room around it at all.
   * Of those places, the first that keeps clear of the agent's card on the bottom edge is taken, and a card
   * next to its part moves up for it. When none does, the card lies over the agent's card rather than over
   * what it is about.
   * `drop` is how far down a card next to its part starts, to leave that part's corner free, and
   * `around` is the box such a card keeps clear of: the element, when `rect` is only what it holds.
   * Decided like `goesAbove`: when it first shows and whenever the page is at rest.
   */
  private beside(part: string, subject: unknown, rect: DOMRect, box: DOMRect, wide: boolean, drop = 0, around: DOMRect = rect): { left: number; top: number } {
    const gap = 10;
    const edge = 8;
    const width = window.innerWidth;
    const height = window.innerHeight;
    const at = (spot: Spot): { left: number; top: number } => {
      if (spot.side === 'right') return { left: rect.right + spot.dx + gap, top: rect.top - 4 + drop + spot.dy };
      if (spot.side === 'left') return { left: rect.left + spot.dx - gap - box.width, top: rect.top - 4 + drop + spot.dy };
      if (spot.side === 'over') return { left: rect.left + spot.dx, top: rect.top + spot.dy };
      const left = Math.min(Math.max(edge, rect.left - 4), width - box.width - edge);
      return { left, top: spot.side === 'above' ? rect.top - box.height - gap : rect.bottom + gap };
    };
    if (this.spotFor[part] !== subject || !this.spots[part] || this.pins.settled) {
      this.spotFor[part] = subject;
      const lowest = Math.max(edge, height - box.height - edge);
      const farthest = Math.max(edge, width - box.width - edge);
      // Beside something near the bottom of the window, the card moves up to stay in view.
      const level = Math.min(Math.max(rect.top - 4 + drop, edge), lowest) - (rect.top - 4 + drop);
      const places: Spot[] = [];
      if (wide && rect.right + gap + box.width <= width - edge) places.push({ side: 'right', dx: 0, dy: level });
      if (rect.bottom + gap + box.height <= height - edge) places.push({ side: 'below', dx: 0, dy: 0 });
      if (rect.top - gap - box.height >= edge) places.push({ side: 'above', dx: 0, dy: 0 });
      // No room under it or over it: next to it, so that what the card is about can still be seen.
      if (around.right + gap + box.width <= width - edge) places.push({ side: 'right', dx: around.right - rect.right, dy: level });
      if (around.left - gap - box.width >= edge) places.push({ side: 'left', dx: around.left - rect.left, dy: level });
      const dock = this.dock.offsetHeight ? this.dock.getBoundingClientRect() : null;
      const clear = (spot: Spot): boolean => {
        if (!dock) return true;
        const { left, top } = at(spot);
        return left + box.width <= dock.left || left >= dock.right || top + box.height <= dock.top || top >= dock.bottom;
      };
      // A card next to its part can also move up, out of the agent's card's way, and still be next to it.
      const lifted = (spot: Spot): Spot[] => {
        if (!dock || (spot.side !== 'right' && spot.side !== 'left')) return [spot];
        const up = dock.top - gap - box.height - at(spot).top;
        return up < 0 && at(spot).top + up >= edge ? [spot, { ...spot, dy: spot.dy + up }] : [spot];
      };
      let spot = places.flatMap(lifted).find(clear) ?? places[0];
      if (!spot) {
        // Something taller than the window has no room around it: the card lies on its corner.
        const left = Math.min(Math.max(rect.right - box.width - 12, edge), farthest);
        const top = Math.min(Math.max(rect.top + 12, edge), lowest);
        spot = { side: 'over', dx: left - rect.left, dy: top - rect.top };
      }
      this.spots[part] = spot;
    }
    return at(this.spots[part] as Spot);
  }

  /**
   * Keeps the tools at their side edge: where the person dragged them, or on the right, half way between
   * the top of the window and the agent's card. There they stay out of the way of the text that is being
   * worked on and of the cards that belong to it, when those reach under them, as in a narrow window.
   */
  private placeRail(parts: (DOMRect | null)[]): void {
    this.railParts = parts;
    if (this.railDrag?.moved) return;
    const size = this.rail.offsetHeight;
    if (!size) return;
    const spot = this.railSpot;
    const left = spot?.side === 'left';
    this.rail.classList.toggle('left', left);
    // The agent's card is on the bottom edge, and grows upwards when it is opened. In the corner of the tools'
    // side they stay above it; anywhere else it leaves them the whole edge.
    const under = !!this.dock.offsetHeight && this.dockAt() === (left ? 'left' : 'right');
    const floor = (under ? this.dock.getBoundingClientRect().top : window.innerHeight) - 8;
    const lowest = Math.max(8, floor - size);
    const home = spot ? Math.min(lowest, Math.max(8, Math.round(spot.at * window.innerHeight - size / 2))) : Math.max(8, Math.round((floor - size) / 2));
    const from = this.rail.offsetLeft - 8;
    const to = this.rail.offsetLeft + this.rail.offsetWidth + 8;
    const near = parts.filter((part): part is DOMRect => !!part && part.width > 0 && part.height > 0 && part.right > from && part.left < to);
    const covers = (top: number): boolean => near.some((part) => part.bottom > top - 8 && part.top < top + size + 8);
    let top = home;
    if (covers(home)) {
      // Just under or just over one of them, whichever free place is nearest.
      const free = near
        .flatMap((part) => [Math.round(part.bottom + 12), Math.round(part.top - size - 12)])
        .filter((at) => at >= 8 && at + size <= floor && !covers(at))
        .sort((one, other) => Math.abs(one - home) - Math.abs(other - home));
      if (free.length) top = free[0] as number;
    }
    if (top === this.railTop) return;
    this.railTop = top;
    this.rail.style.top = `${top}px`;
  }

  /** Whether an element fills its line, so that what is beside it is not the rest of its sentence. */
  private fillsLine(element: Element | null): boolean {
    return !!element && !getComputedStyle(element).display.startsWith('inline');
  }

  private place(): void {
    if (this.peeking) {
      // Held still until the button is let go. A picture whose element went away goes with it.
      if (this.looking && !this.looking.isConnected) this.showBefore(null);
      return;
    }
    if (this.frames++ % 20 === 0) this.mount();
    this.showCursor(this.cursor);
    const width = window.innerWidth;
    const active = this.session.active;
    const moving = !this.pins.settled;
    if (this.wasMoving && !moving) this.hoverAgain();
    this.wasMoving = moving;

    // What the pointer is over.
    const hover = this.on && this.hover && this.hover.block.isConnected && this.hover.block !== this.selected ? this.hover : null;
    const hoverRect = hover ? hover.block.getBoundingClientRect() : null;
    if (hover && hoverRect && hoverRect.width > 0 && hoverRect.height > 0) {
      size(this.hoverOutline, hoverRect.width + 6, hoverRect.height + 6);
      this.hoverOutline.classList.toggle('locked', !!this.hoverInfo?.locked);
      this.pins.place(this.hoverPin, hover.block, hoverRect.left - 3, hoverRect.top - 3);
      // The card for a note says what it is about; the label would only lie over it.
      const noted = this.pop?.kind === 'note' && this.pop.element === hover.block;
      if (this.hoverInfo && !active && !noted) {
        if (this.tag.dataset.text !== this.hoverInfo.text) {
          this.tag.dataset.text = this.hoverInfo.text;
          this.tag.replaceChildren(...(this.hoverInfo.locked ? [glyph('lock')] : []), this.hoverInfo.text);
        }
        this.tag.classList.toggle('locked', this.hoverInfo.locked);
        const above = this.goesAbove('tag', hover.block, () => hoverRect.top - 26 > 4);
        this.pins.place(this.tagPin, hover.block, Math.max(4, hoverRect.left - 3), above ? hoverRect.top - 26 : hoverRect.bottom + 6);
      } else {
        this.tagPin.show(false);
      }
    } else {
      this.hoverPin.show(false);
      this.tagPin.show(false);
    }

    // What is being retyped or is picked.
    const reworded = this.pop?.kind === 'wordings' && this.pop.element instanceof HTMLElement ? this.pop.element : null;
    const subject = active?.clone ?? reworded ?? (this.on ? this.selected : null);
    const subjectRect = subject?.isConnected ? subject.getBoundingClientRect() : null;
    if (subject && subjectRect && subjectRect.width > 0 && subjectRect.height > 0) {
      size(this.activeOutline, subjectRect.width + 8, subjectRect.height + 8);
      this.pins.place(this.activePin, subject, subjectRect.left - 4, subjectRect.top - 4);
      // While another card is open for the same text, this one makes way for it.
      if (this.sheet.childNodes.length && !this.pop) {
        this.sheetPin.show(true);
        const at = this.beside('sheet', subject, subjectRect, this.sheet.getBoundingClientRect(), this.fillsLine(subject));
        this.pins.place(this.sheetPin, subject, Math.round(at.left), Math.round(at.top));
      } else {
        this.sheetPin.show(false);
      }
    } else {
      this.activePin.show(false);
      this.sheetPin.show(false);
    }

    for (const marker of this.markers.values()) {
      const rect = this.markerRect(marker);
      if (!rect) {
        marker.pin.show(false);
        continue;
      }
      marker.pin.show(true);
      const wide = marker.button.offsetWidth || 22;
      const left = Math.round(Math.min(rect.right - 8, width - wide - 4));
      this.pins.place(marker.pin, marker.key.isConnected ? marker.key : null, left, Math.round(rect.top - 13));
      // A marker would otherwise show through a header its element has scrolled under.
      if (!moving || this.markers.size <= 30) marker.button.toggleAttribute('data-covered', this.covered(marker.key, left + wide / 2, rect.top - 2));
    }

    if (this.looking) {
      const rect = this.looking.isConnected ? this.looking.getBoundingClientRect() : null;
      if (rect?.width && rect.height) this.pins.place(this.lookPin, this.looking, rect.left, rect.top);
      else this.showBefore(null);
    }

    const pop = this.pop;
    if (pop) {
      const rect = pop.rect();
      if (!rect) {
        this.closePopover();
      } else {
        this.popPin.show(true);
        // A marker's place is taken from what its element holds. Its card keeps clear of the whole element,
        // and starts under the marker, which sits on the corner the card would cover.
        const own = pop.kind === 'items' && pop.element?.isConnected ? pop.element.getBoundingClientRect() : null;
        const left = own ? Math.min(own.left, rect.left) : rect.left;
        const around = own ? new DOMRect(left, rect.top, Math.max(own.right, rect.right) - left, rect.height) : rect;
        const at = this.beside('pop', pop, rect, this.popover.getBoundingClientRect(), !!pop.wide, own ? 18 : 0, around);
        this.pins.place(this.popPin, pop.element?.isConnected ? pop.element : null, Math.round(at.left), Math.round(at.top));
      }
    }
    // Not in the middle of a scroll: the tools would chase the text up and down the window.
    if (!moving) {
      const shown = (pin: Pin, part: HTMLElement): DOMRect | null => (pin.shown ? part.getBoundingClientRect() : null);
      this.placeRail([subjectRect, shown(this.sheetPin, this.sheet), shown(this.popPin, this.popover)]);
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
