import { h } from './build.js';
import { DARK_ATTR, HOST_TAG, STYLE_ATTR, cloneOf, inUi } from './dom.js';
import type { Editor } from './editor.js';
import { HOVER_EVENTS } from './events.js';
import { Movement } from './movement.js';
import { Pins } from './pins.js';
import { css, pageCss } from './styles.js';
import { Tips } from './tip.js';
import { watchTone } from './tone.js';

/** What a modal from a UI library puts on everything outside it, to hide it or make it inert. */
const SHUT_OUT = ['aria-hidden', 'data-aria-hidden', 'inert'];
/** Events in the editor's own interface that the page is not to react to. */
const KEPT_IN = ['keydown', 'keyup', 'keypress', 'input', 'click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'wheel', 'focusin', ...HOVER_EVENTS];
/** How long the parts are still placed on every frame after something moved. */
const MOMENT_MS = 200;
/** How often a page that is still is looked at, for what nothing tells of: a style sheet that a script changes, say. */
const GLANCE_MS = 250;
/** How many frames pass before the place of the editor's element in the page is looked at again. */
const FRAMES_BETWEEN_LOOKS = 20;
/** How often the editor's element is moved after a layer the page added. A page may add them without end. */
const MOST_MOVES = 40;
/** How long a press is waited for. One that is let go outside the window is never heard of. */
const LONGEST_PRESS_MS = 1500;

/** A part of the editor's interface. */
export interface Part {
  /** Something changed: draws again what shows it. */
  update?(): void;
  /** Puts what it drew in its place. */
  place?(): void;
}

/** What keeps the editor still for as long as a button is held. */
interface Hold {
  place(): void;
  end(redraw?: boolean): void;
}

/** The editor's own element in the page, and the one place that decides when what is in it is drawn and placed. */
export class Stage {
  readonly host = document.createElement(HOST_TAG);
  readonly root = this.host.attachShadow({ mode: 'open' });
  readonly pins: Pins;
  readonly tips: Tips;
  /** Reads again whether the page is light or dark, which all the editor draws follows. */
  readonly readTone: () => void;
  /** Drawn and placed in this order. */
  private parts: Part[] = [];
  /** While something holds the editor still, nothing is drawn again or put somewhere else. */
  hold: Hold | null = null;

  private readonly movement = new Movement(
    () => this.wake(),
    () => this.nextFrame(),
  );
  /** The frame the parts are placed on next, and until when they are placed on every one. */
  private frame = 0;
  private awakeUntil = 0;
  private glance = 0;
  private frames = 0;
  private moves = 0;
  /** A press on the interface that is not let go yet, and whether something waits to be drawn until it is. */
  private pressed = false;
  private stale = false;
  private pressTimer = 0;

  constructor(private readonly editor: Editor) {
    this.tips = new Tips(this.root, (name) => editor.explain(name));
    // An element the editor made is its own to name. One of the page's is, once React has it.
    const mayName = (element: Element): boolean => !!cloneOf(element) || editor.session.hydration.settledFor(element);
    this.pins = new Pins(this.host, css, mayName, (root) => this.tips.watch(root));
    this.pins.style(this.root);
    document.head.append(h('style', { [STYLE_ATTR]: true }, pageCss));
    this.readTone = watchTone(this.host, (name) => name.startsWith('data-lw'), (dark) => this.host.toggleAttribute(DARK_ATTR, dark));
    this.keepToItself();
  }

  /** Puts the editor in the page, whole: what its parts mark their own elements with is there before the page has them. */
  start(parts: Part[]): void {
    this.parts = parts;
    this.mount();
  }

  /** Draws what changed and puts everything in its place. */
  render(): void {
    // A button that is replaced while it is held gets no click: what changed is drawn when it is let go.
    if (this.pressed || this.hold) {
      this.stale = true;
    } else {
      for (const part of this.parts) part.update?.();
      // At once, not a frame later: what was just drawn would show where it stood before.
      this.place();
      this.tips.update();
    }
    this.movement.listen(this.editor.open);
    this.wake();
  }

  /** Places the parts on every frame, until nothing on the page has moved for a moment. Hidden, the editor follows nothing. */
  wake(): void {
    this.awakeUntil = performance.now() + MOMENT_MS;
    this.nextFrame();
  }

  private nextFrame(): void {
    if (!this.editor.open) return;
    window.clearTimeout(this.glance);
    this.frame ||= requestAnimationFrame(() => this.tick());
  }

  private tick(): void {
    this.frame = 0;
    if (!this.editor.open) return;
    if (this.place()) return this.wake();
    if (performance.now() < this.awakeUntil || this.pins.animated) return this.nextFrame();
    this.frames = 0;
    this.glance = window.setTimeout(() => this.nextFrame(), GLANCE_MS);
  }

  /** Puts everything the editor draws where it belongs now. Returns whether anything it is attached to has moved. */
  place(): boolean {
    if (this.hold) {
      this.hold.place();
      return false;
    }
    if (!this.host.isConnected || this.frames++ % FRAMES_BETWEEN_LOOKS === 0) this.mount();
    for (const part of this.parts) part.place?.();
    return this.pins.sweep();
  }

  /** Keeps the editor's element in the page: in the modal dialog that is open, if there is one, and after everything else. */
  private mount(): void {
    const modals = [...document.querySelectorAll('dialog[open]')].filter((dialog) => dialog.matches(':modal'));
    const parent = modals.at(-1) ?? document.body;
    if (this.host.parentNode === parent) {
      // A layer the page adds later can hold a pin only when the editor's element comes after it. Moving that
      // element takes the caret out of it, so it stays while the person is typing in it.
      let later = this.host.nextElementSibling;
      while (later && /^(script|style|link|template|noscript)$/.test(later.localName)) later = later.nextElementSibling;
      if (!later || this.pressed || this.moves >= MOST_MOVES || this.host.contains(document.activeElement)) return;
      this.moves++;
    }
    parent.append(this.host);
    this.pins.retry();
  }

  /** The editor is not part of the page: the page hears nothing of what happens in it, and cannot shut it out. */
  private keepToItself(): void {
    for (const type of KEPT_IN) this.host.addEventListener(type, (event) => event.stopPropagation());
    this.host.addEventListener('pointerdown', () => this.press());
    const capture = { capture: true };
    for (const type of ['pointerup', 'pointercancel']) {
      // The click comes right after the release, in the same turn: it is waited for.
      window.addEventListener(type, () => this.pressed && window.setTimeout(() => this.release(), 0), capture);
    }
    const shutOut = (): void => SHUT_OUT.filter((name) => this.host.hasAttribute(name)).forEach((name) => this.host.removeAttribute(name));
    new MutationObserver(shutOut).observe(this.host, { attributeFilter: SHUT_OUT });
    // A modal from a UI library pulls the focus back when it leaves the modal. It does not hear of it going to the editor.
    const heard = (event: FocusEvent): void => {
      const leaves = event.type === 'focusout' && inUi(event.relatedTarget as Node | null);
      if (leaves || inUi(event.target as Node)) event.stopImmediatePropagation();
    };
    window.addEventListener('focusin', heard, capture);
    window.addEventListener('focusout', heard, capture);
  }

  private press(): void {
    this.pressed = true;
    window.clearTimeout(this.pressTimer);
    this.pressTimer = window.setTimeout(() => this.release(), LONGEST_PRESS_MS);
  }

  private release(): void {
    window.clearTimeout(this.pressTimer);
    if (!this.pressed) return;
    this.pressed = false;
    if (!this.stale) return;
    this.stale = false;
    this.render();
  }
}
