import { baseCss } from './base-styles.js';
import { DARK_ATTR, HOST_TAG, inUi } from './dom.js';
import { HOVER_EVENTS } from './events.js';
import { watchTone } from './tone.js';

/** What a modal from a UI library puts on everything outside it, to hide it or make it inert. */
const SHUT_OUT = ['aria-hidden', 'data-aria-hidden', 'inert'];
/** Events in the editor's own interface that the page is not to react to. */
const KEPT_IN = ['keydown', 'keyup', 'keypress', 'input', 'click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'wheel', 'focusin', ...HOVER_EVENTS];
/** How often the editor's element is moved after a layer the page added. A page may add them without end. */
const MOST_MOVES = 40;
/** How long a press is waited for. One that is let go outside the window is never heard of. */
const LONGEST_PRESS_MS = 1500;
/** Whether a style sheet can be built in a script and shared by several roots. */
export const SHEETS = 'adoptedStyleSheets' in Document.prototype && 'replaceSync' in CSSStyleSheet.prototype;

/** What dresses a shadow root in these styles, in place of those it had. */
export function dresser(css: string): (root: ShadowRoot) => void {
  if (!SHEETS) return (root) => root.prepend(Object.assign(document.createElement('style'), { textContent: css }));
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  return (root) => (root.adoptedStyleSheets = [sheet]);
}

/** The editor's own element in the page, which is kept in it and shut off from it. */
export class Host {
  readonly el = document.createElement(HOST_TAG);
  readonly root = this.el.attachShadow({ mode: 'open' });
  /** Reads again whether the page is light or dark, which all the editor draws follows. */
  readonly readTone: () => void;
  /** Whether a button in it is held down. One that is moved or replaced meanwhile gets no click. */
  pressed = false;
  /** Called when that button is let go, and when the element was put somewhere else in the page. */
  released?: () => void;
  moved?: () => void;
  private moves = 0;
  private pressTimer = 0;

  constructor() {
    dresser(baseCss)(this.root);
    this.readTone = watchTone(this.el, (name) => name.startsWith('data-lw'), (dark) => this.el.toggleAttribute(DARK_ATTR, dark));
    this.keepToItself();
    this.mount();
    // The page may take the element out, add a layer after it, or open a dialog that nothing outside shows over.
    new MutationObserver(() => this.mount()).observe(document, { subtree: true, childList: true, attributeFilter: ['open'] });
  }

  /** Keeps the element in the page: in the modal dialog that is open, if there is one, and after everything else. */
  private mount(): void {
    const modals = [...document.querySelectorAll('dialog[open]')].filter((dialog) => dialog.matches(':modal'));
    const parent = modals.at(-1) ?? document.body;
    if (this.el.parentNode === parent) {
      // A layer the page adds later can hold a pin only when the editor's element comes after it. Moving that
      // element takes the caret out of it, so it stays while the person is typing in it.
      let later = this.el.nextElementSibling;
      while (later && /^(script|style|link|template|noscript)$/.test(later.localName)) later = later.nextElementSibling;
      if (!later || this.pressed || this.moves >= MOST_MOVES || this.el.contains(document.activeElement)) return;
      this.moves++;
    }
    parent.append(this.el);
    this.moved?.();
  }

  /** The editor is not part of the page: the page hears nothing of what happens in it, and cannot shut it out. */
  private keepToItself(): void {
    for (const type of KEPT_IN) this.el.addEventListener(type, (event) => event.stopPropagation());
    this.el.addEventListener('pointerdown', () => this.press());
    const capture = { capture: true };
    for (const type of ['pointerup', 'pointercancel']) {
      // The click comes right after the release, in the same turn: it is waited for.
      window.addEventListener(type, () => this.pressed && window.setTimeout(() => this.release(), 0), capture);
    }
    const shutOut = (): void => SHUT_OUT.filter((name) => this.el.hasAttribute(name)).forEach((name) => this.el.removeAttribute(name));
    new MutationObserver(shutOut).observe(this.el, { attributeFilter: SHUT_OUT });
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
    this.released?.();
  }
}
