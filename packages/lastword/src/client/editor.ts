import { type AgentActivity, CLIP_SECONDS, type ClientConfig, type Clip, type Edit, type VariationRequest, aboutPage, inRound } from '../shared/protocol.js';
import { HubClient } from './api.js';
import { ALT, type Child, MOD, button, glyph, grow, h, isMac, keepCaret, line, onEnter, sendButton, solid, tool } from './build.js';
import { type Pop, Items } from './card.js';
import { askLine } from './choices.js';
import { type ClipHost, ClipRecorder, ClipSlot } from './clip.js';
import { DockPlace } from './dock-place.js';
import { DARK_ATTR, HOST_TAG, MODE_ATTR, STYLE_ATTR, blockFor, cloneOf, fillsLine, inUi, placeCaret, rectOf, remember, textAt, textNodesIn } from './dom.js';
import { HOVER_EVENTS, cancelsDefault } from './events.js';
import { LANDED_MARK_MS, MARKER_SIZE, type Marker, type Wording, covered, holdsBlocks, markedRect, markerSpot, stillChanged, toneOf } from './markers.js';
import { Peek } from './peek.js';
import { modelPicker } from './picker.js';
import { type Pin, Pins } from './pins.js';
import { type Mode, Rail } from './rail.js';
import { wrapsTo } from './ring.js';
import { Session } from './session.js';
import { Spots } from './spots.js';
import { ClipPictures } from './pictures.js';
import { answered, clip, comparing, startsClaudeCode, statusLine, summary, toDecide, versionInCode } from './status.js';
import { keptStrip } from './strip.js';
import { css, pageCss } from './styles.js';
import { type Target, isText, nameOf, targetAt } from './target.js';
import { EXPLAIN_ATTR, Tips } from './tip.js';
import { watchTone } from './tone.js';
import { beforeComposing, cutFrom, keepUnseen, oneLine, selectAllOf, typeInto } from './unseen.js';
import { ANY_VERSIONS, Flip, VersionsCard, askVersions } from './versions.js';
import { Wordings, wordingsToAsk } from './wordings.js';

declare global {
  interface Window {
    __lastWord?: ClientConfig;
    __lastWordLoaded?: boolean;
  }
}

/** What a modal from a UI library puts on everything outside it, to hide it or make it inert. */
const SHUT_OUT = ['aria-hidden', 'data-aria-hidden', 'inert'];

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

/** Scrolls the list of a card, if it must, so that a note's box to answer in and the buttons under it are in view. */
function showAnswer(box: HTMLElement): void {
  const list = box.closest<HTMLElement>('.items');
  const item = box.closest<HTMLElement>('.item');
  if (!list || !item) return;
  const end = list.getBoundingClientRect().top + list.clientTop + list.clientHeight - parseFloat(getComputedStyle(list).paddingBottom);
  const below = item.getBoundingClientRect().bottom - end;
  if (below > 0) list.scrollTop += Math.ceil(below);
}

/** Sets the size of a box, leaving the page alone when nothing changed. */
function size(box: HTMLElement, width: number, height: number): void {
  const next = `${Math.round(width)}x${Math.round(height)}`;
  if (box.dataset.size === next) return;
  box.dataset.size = next;
  box.style.width = `${Math.round(width)}px`;
  box.style.height = `${Math.round(height)}px`;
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

/** Where this tab remembers which part of the agent's card is open, and what the person asked to see on another page. */
const PANEL = 'lastword:panel';
const ASKED = 'lastword:asked';
/** How long a page has to show what was asked for: its text may come from data that is still loading. */
const ASKED_MS = 8000;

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
  /** "Hold to see original" on the card of a change, and the picture of how an element looked. */
  private readonly peek: Peek;
  /** Which version of a note is on show over its element. */
  private readonly flip: Flip;
  /** The card of a note with versions: flipping between them, what can be done about them, and the trial of one. */
  private readonly versionsCard: VersionsCard;
  /** The entry of each change on the card of its element. */
  private readonly items: Items;
  /** Other wordings of a text, tried on in the text itself. */
  private readonly wordings: Wordings;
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
  /** What the person asked to see on this page from another one, a change or a text's versions, until it can be shown. */
  private asked: { id: string; until: number } | null = null;
  private askedTimer = 0;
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
    this.session = new Session(api, { changed: () => this.render(), notify: (message) => this.toast(message), mayReload: () => !this.unsaved() });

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
    this.versionsCard = new VersionsCard(this.session, this.peek, this.flip, this.popover, { pop: () => this.pop, setMode: (mode) => this.setMode(mode) });
    this.items = new Items(this.session, this.peek, this.flip, this.versionsCard, {
      clipOn: (clip, earlier) => this.clipOn(clip, earlier),
      openInEditor: (target) => this.openInEditor(target),
      editAgain: (edit) => this.editAgain(edit),
      send: (only) => this.send(only),
      drafts: this.drafts,
      held: this.held,
    });
    this.wordings = new Wordings(this.session, this.popPin, {
      openPopover: (pop, extra, ...content) => this.openPopover(pop, extra, ...content),
      closePopover: () => this.closePopover(),
      render: () => this.render(),
      toast: (message) => this.toast(message),
    });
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
      () => this.session.page,
    );
    try {
      this.live = localStorage.getItem('lastword:live') === '1';
      this.open = localStorage.getItem('lastword:open') === '1';
      this.rail.restore();
      this.dockPlace.restore();
      const mode = sessionStorage.getItem('lastword:mode');
      if (this.open && (mode === 'edit' || mode === 'note')) this.setMode(mode);
      const tab = sessionStorage.getItem(PANEL);
      if (this.open && (tab === 'changes' || tab === 'agent')) this.showPanel(tab);
      const asked = sessionStorage.getItem(ASKED);
      sessionStorage.removeItem(ASKED);
      if (this.open && asked) this.asked = { id: asked, until: Date.now() + ASKED_MS };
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
      this.putAway();
    }
    this.render();
  }

  /** Closes everything of the editor that lies over the page, and switches its mode off: what hiding it does. */
  private putAway(): void {
    this.setMode('off');
    this.closePopover();
    this.tips.hide();
    this.showPanel(null);
    this.pickerOpen = false;
    this.revealed.clear();
    const focused = this.root.activeElement;
    if (focused instanceof HTMLElement) focused.blur();
  }

  private setMode(mode: Mode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    // A click that still waits for the hub was made in the mode that is over.
    this.activations++;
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
      if (this.pop && !this.versionsCard.trying()) {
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
    this.closePopover();
    this.showPanel(null);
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
    const data = !!node && (await this.session.isAllData(block));
    if (turn !== this.activations || !block.isConnected) return;
    this.focusText = node;
    if (data) {
      this.selected = block;
      this.render();
      return;
    }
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
      else if (this.pop) this.closePopover(false);
      else if (active) this.session.cancel();
      else if (this.selected) this.selected = null;
      else if (this.panelOpen) this.showPanel(null);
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
      this.closePopover(false);
    } else {
      this.showPanel(null);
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
    if (handed > 0 && !this.agentThere()) this.showPanel('agent');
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

  /** Whether the person has begun something that is kept in this page alone: words not sent yet, or a clip. */
  private unsaved(): boolean {
    if (this.recorder.on || this.pop?.kind === 'note' || this.drafts.size) return true;
    return !!this.message.value.trim() || [this.messageClip, ...this.answerClips.values()].some((slot) => slot.holds);
  }

  /** Writes to the agent about the page as a whole. */
  private sendMessage(): void {
    const text = this.message.value.trim();
    if (this.messageClip.waitsForWords(text) || !text) return;
    this.message.value = '';
    this.fitMessage();
    // The answer is worth watching come in.
    this.showPanel('agent');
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

  /** Closes the card that is open. What was being written in it is kept, unless the person turned it away with Escape. */
  private closePopover(keep = true): void {
    const pop = this.pop;
    if (!pop) return;
    this.pop = null;
    // A card that goes while its button is held takes what it showed with it. Whoever closed it draws next.
    this.peek.end(false);
    this.popover.replaceChildren();
    this.popPin.show(false);
    if (pop.kind === 'items') this.revealed.clear();
    if (keep) pop.leave?.();
    pop.close?.();
  }

  /** Whether a marker's popover is open. */
  private showsItems(key: Element): boolean {
    return this.pop?.kind === 'items' && this.pop.element === key;
  }

  /** Goes to the page something was made on, to show it there. */
  private showOn(page: string, id: string): void {
    remember(ASKED, id, true);
    location.assign(page);
  }

  /**
   * Shows what the person asked for on another page, as soon as this one has it. A page may still be loading its data:
   * it gets a while, and anything the person opens meanwhile comes first.
   */
  private showAsked(): void {
    if (!this.asked) return;
    const { id, until } = this.asked;
    const edit = this.session.edit(id);
    const request = this.session.state.variations.find((one) => one.id === id);
    const there = edit ? this.session.anchors(edit).length > 0 : !!request && !!this.session.textFor(request);
    const left = until - Date.now();
    window.clearTimeout(this.askedTimer);
    if (!there && left > 0 && !this.pop && !this.session.active) {
      this.askedTimer = window.setTimeout(() => this.render(), Math.min(left, 500));
      return;
    }
    this.asked = null;
    if (this.pop || this.session.active) return;
    if (edit?.page === this.session.page) this.reveal(edit);
    else if (request?.page === this.session.page && there) this.revealWordings(request);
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
    const edit = tried.find((one) => one.id === this.versionsCard.trialCard);
    if (!edit || this.pop || this.versionsCard.resumed.has(edit.id)) return;
    const marker = [...this.markers.values()].find((item) => item.ids.includes(edit.id));
    if (!marker) return;
    this.openItems(marker.ids, marker.key, () => markedRect(marker));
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
      // was: a card that already holds a clip of the note is taller than it shows. Its first height, when it is made,
      // scrolls nothing.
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
      for (const edit of edits) items.append(this.items.itemOf(edit, agent, answers));

      const nodes: Child[] = [items];
      // A card of versions is kept short, to find room beside what is compared: its way to the code is in its head.
      const placed = edits.some(comparing) ? undefined : edits.find((edit) => this.session.placeOf(edit));
      const foot = h('div', { class: 'foot' });
      if (!element) foot.append(h('span', { class: 'grow', style: 'color:var(--muted);font-size:12px;align-self:center' }, 'Not on the page right now.'));
      const wordingNow = (): Wording | undefined => (element ? this.markers.get(element)?.wordings[0] : undefined);
      if (wordingNow()) {
        foot.append(
          button(
            'Versions of this text',
            () => {
              const wording = wordingNow();
              if (wording) this.wordings.open(wording.node, wording.request);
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
    /** Whether a list is scrolled to its end, were it `height` tall. */
    const atEndOf = (list: Element, height = list.scrollHeight): boolean => height - list.scrollTop - list.clientHeight < 8;
    /**
     * A list that is read at its end stays there as what it holds grows after it was drawn: the pictures of a clip
     * come a moment later, and push the box to answer in and its buttons down, out of sight.
     */
    const keepEnd = (list: HTMLElement): void => {
      growth?.disconnect();
      // A scroll is judged by how tall the list was when it was last looked at: the browser tells of one a frame
      // later, and what the list holds may have grown again in that frame, which would make the end look left.
      let height = list.scrollHeight;
      let atEnd = atEndOf(list, height);
      list.addEventListener('scroll', () => (atEnd = atEndOf(list, height)), { passive: true });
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
      const atEnd = !!list && atEndOf(list);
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
      this.versionsCard.resumed.add(tried.id);
      this.versionsCard.markTrialCard(tried.id);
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
        key: (event) => this.versionsCard.flipKey(round(), event) || this.peek.key(event),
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
            if (this.redrawn || this.recorder.on) this.versionsCard.resumed.delete(id);
            else if (this.versionsCard.trialCard === id) this.versionsCard.markTrialCard('');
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
   * Writes a note for the agent, pinned to an element. `quote` holds the words the person had selected.
   * `resumed` is the box as it was when the person began to record a clip for it: its words, the clip, and how many
   * versions it asked for.
   */
  private openNote(block: HTMLElement, existing?: Edit, quote?: string, resumed?: { text: string; recorded: ClipSlot; versions: number | undefined }): void {
    const input = h('textarea', { placeholder: 'What should change here?', rows: 2, 'aria-label': 'Note for the agent' });
    input.value = resumed?.text ?? existing?.note ?? '';
    const fit = (): void => grow(input, 60, 180);
    input.addEventListener('input', fit);
    const ask = askVersions(resumed ? resumed.versions : existing?.versions?.count, () => ready());
    // After a recording the box comes back as it was, and with what was recorded.
    const host = this.clipHost(() => this.openNote(block, existing, quote, { text: input.value, recorded, versions: ask.count() }));
    const recorded = resumed?.recorded ?? new ClipSlot(this.recorder, host, existing?.clip, () => (block.isConnected ? block : null));
    recorded.host = host;
    let done = false;
    const save = (sendNow: boolean, leaving = false): void => {
      if (done) return;
      // Asked for versions and told nothing more, the agent decides what they are to vary. A box that is left says less.
      const note = input.value.trim() || (ask.count() && !leaving ? ANY_VERSIONS : '');
      // A box that is left with a clip and no words goes, like an empty note.
      if (!leaving && recorded.waitsForWords(note)) return;
      if (!leaving && !note) return input.focus({ preventScroll: true });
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
    /** There is nothing to send until something is asked for: in words, or as versions to compare. */
    const ready = (): void => {
      input.placeholder = ask.count() ? 'What should they try? Leave it empty to let the agent decide' : 'What should change here?';
      for (const way of ways) way.toggleAttribute('disabled', !input.value.trim() && !ask.count() && !recorded.holds);
    };
    input.addEventListener('input', ready);
    ready();
    this.openPopover(
      {
        kind: 'note',
        element: block,
        // What was written is not lost when the element goes meanwhile: the box waits over the agent's card.
        rect: () => (block.isConnected ? rectOf(block) : this.dock.getBoundingClientRect()),
        wide: fillsLine(block),
        // A note that was written is kept when the person goes on to something else, but for recording a clip for it.
        leave: () => this.recorder.on || save(false, true),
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

  /** Opens the versions that were asked for a text, from the list of everything that waits. */
  private revealWordings(request: VariationRequest): void {
    if (request.page !== this.session.page) {
      this.showOn(request.page, request.id);
      return;
    }
    const node = this.session.textFor(request);
    if (!node) {
      // The text they were written for is gone from the page: there is nothing to put them in.
      this.session.cancelVariations(request.id);
      this.toast('That text is no longer on this page, so its versions were cleared.');
      this.render();
      return;
    }
    node.parentElement?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    this.wordings.open(node, request);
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
      this.showAsked();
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

  /** Opens the agent's card on one of its parts, or closes it. It stays that way from page to page, in this tab. */
  private showPanel(tab: 'changes' | 'agent' | null): void {
    this.panelOpen = !!tab;
    if (tab) this.tab = tab;
    remember(PANEL, tab ?? '', true);
  }

  private togglePanel(tab: 'changes' | 'agent'): void {
    this.showPanel(this.panelOpen && this.tab === tab ? null : tab);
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
      list.push(h('div', { class: 'group' }, 'Versions of a text', h('span', null, `· ${wordings.length}`)));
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
      this.showOn(edit.page, edit.id);
      return;
    }
    // A note that is done has no marker any more. Asked for, it gets one back.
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
      if (!this.changed('sheet', 'active', this.ident(active), this.ident(node), preview, shared, this.wordings.count, this.live)) return;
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
          askLine({
            count: this.wordings.count,
            change: (to) => {
              this.wordings.count = wordingsToAsk(to);
              this.render();
            },
            ask: () => {
              this.session.commit();
              if (node?.isConnected) this.wordings.open(node);
              this.render();
            },
            title: 'Other ways to say it, to compare here',
            disabled: noWordings,
          }),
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
   * A marker on everything that waits, is on its way, or went wrong. One that has landed says so for a moment. A note
   * is then done and its marker goes; a text that was edited keeps a quiet dot, so that it can still be told which
   * were, until the change is cleared.
   */
  private renderMarkers(): void {
    /** What one marker is for: the nodes it covers, and what was changed, noted or asked for there. */
    type Group = { nodes: (HTMLElement | Text)[]; edits: Edit[]; wordings: Wording[]; quiet: boolean };
    const groups = new Map<Element, Group>();
    const groupOf = (key: Element): Group => {
      let group = groups.get(key);
      if (!group) groups.set(key, (group = { nodes: [], edits: [], wordings: [], quiet: true }));
      return group;
    };
    const now = Date.now();
    let nextGoes = Infinity;
    const activeId = this.session.active?.editId;
    for (const edit of this.open ? this.session.pageEdits() : []) {
      if (edit.id === activeId) continue;
      let lasts = true;
      let quiet = false;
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
        quiet = !lasts && stillChanged(edit, this.session.state.edits);
      }
      for (const anchor of this.session.anchors(edit)) {
        const key = anchor instanceof Text ? (blockFor(anchor) ?? anchor.parentElement) : anchor;
        if (!key) continue;
        if (!lasts && !quiet && !this.revealed.has(edit.id) && !this.showsItems(key)) continue;
        const group = groupOf(key);
        if (!group.nodes.includes(anchor)) group.nodes.push(anchor);
        if (!group.edits.includes(edit)) group.edits.push(edit);
        if (!quiet) group.quiet = false;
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
      group.quiet = false;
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
          else if (!made.ids.length && made.wordings.length) this.wordings.open(made.wordings[0].node, made.wordings[0].request);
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
      const sig = `${tone}|${texts}|${notes}|${open}|${asked.join()}|${inCode}|${group.quiet}`;
      if (sig === marker.sig) continue;
      marker.sig = sig;
      marker.wide = 0;
      marker.button.className = `marker${open ? ' open' : ''}${group.quiet ? ' quiet' : ''}`;
      marker.button.dataset.tone = tone;
      const what = [
        texts ? (texts === 1 ? 'a text change' : `${texts} text changes`) : '',
        notes ? (notes === 1 ? 'a note' : `${notes} notes`) : '',
        asked.length ? 'versions of a text' : '',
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
      if (group.quiet) {
        marker.button.replaceChildren();
        continue;
      }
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
    if (!this.host.isConnected || this.frames++ % 20 === 0) this.mount();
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
        this.pins.place(this.popPin, pop.anchor?.() ?? (pop.element?.isConnected ? pop.element : null), Math.round(at.left), Math.round(at.top));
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
