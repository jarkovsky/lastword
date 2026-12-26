import { inWindow, shiftInto } from './bounds.js';
import { PIN_ATTR, PIN_TAG, STAYS_ATTR } from './dom.js';
import { SHEETS } from './host.js';

/** Whether the browser can attach one element to another (CSS anchor positioning). */
const NATIVE = typeof CSS !== 'undefined' && CSS.supports('anchor-name: --a') && CSS.supports('left: anchor(left)');

/**
 * How long after a scroll a pin's own place cannot be trusted. Right after a
 * scroll the browser still reports an attached pin where it was before.
 */
const SCROLL_SETTLE_MS = 120;

/** Hides a pin whose element is scrolled out of its scroller. Browsers that know only the older spelling, `anchors-visible`, get that one. */
const VISIBLE = typeof CSS !== 'undefined' && CSS.supports('position-visibility', 'anchor-visible') ? 'anchor-visible' : 'anchors-visible';

const anchorName = (number: number): string => `--lw-pin-${number}`;

/** A piece of the interface that is attached to an element of the page. */
export class Pin {
  /** The element the browser moves this pin with, when it does. */
  private anchor: Element | null = null;
  /** Where the pin was last asked to be, as an offset from its anchor's box. */
  private rx = 0;
  private ry = 0;
  /** The shift written to the pin. NaN until one is written from where the pin is. */
  private tx = NaN;
  private ty = NaN;
  /** Whether the pin is displayed. */
  shown = false;
  /** How far it is moved from where it belongs, to be whole in the window. */
  shift = { x: 0, y: 0 };

  /** @param laid Whether it is laid over its element, wherever that is. Any other pin is kept whole in the window. */
  constructor(
    readonly el: HTMLElement,
    readonly root: ShadowRoot,
    readonly laid: boolean,
  ) {}

  private write(x: number, y: number): void {
    if (x === this.tx && y === this.ty) return;
    this.tx = x;
    this.ty = y;
    this.el.style.translate = `${Math.round(x * 100) / 100}px ${Math.round(y * 100) / 100}px`;
  }

  show(on: boolean): void {
    if (on === this.shown) return;
    this.shown = on;
    this.el.style.display = on ? '' : 'none';
    if (!on) this.detach();
  }

  private detach(): void {
    if (!this.anchor) return;
    this.anchor = null;
    this.el.style.removeProperty('position-anchor');
    this.el.style.left = '0';
    this.el.style.top = '0';
    this.tx = NaN;
  }

  /** Places the pin from the script, with nothing to hold on to. */
  free(x: number, y: number): void {
    this.detach();
    if (Number.isNaN(this.tx)) {
      this.write(x, y);
      return;
    }
    // Where the pin is tells where its own corner of the window is: not at the
    // window's corner when something around the editor moves its layer.
    const at = this.el.getBoundingClientRect();
    this.write(x - (at.left - this.tx), y - (at.top - this.ty));
  }

  /**
   * Attaches the pin to a named element, whose box is `box`, at a point of the window. `settled` says the
   * pin's own place can be trusted. Returns false when the browser did not attach it.
   */
  attach(anchor: Element, name: string, box: DOMRect, x: number, y: number, settled: boolean): boolean {
    const rx = x - box.left;
    const ry = y - box.top;
    if (this.anchor !== anchor) {
      this.anchor = anchor;
      this.el.style.setProperty('position-anchor', name);
      this.el.style.left = 'anchor(left)';
      this.el.style.top = 'anchor(top)';
      this.rx = rx;
      this.ry = ry;
      this.write(rx, ry);
    } else {
      // The browser has moved the pin with its element. Only a change against the element is written.
      const dx = rx - this.rx;
      const dy = ry - this.ry;
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
        this.rx = rx;
        this.ry = ry;
        this.write(this.tx + dx, this.ty + dy);
      }
    }
    if (!settled) return true;
    const at = this.el.getBoundingClientRect();
    const ex = x - at.left;
    const ey = y - at.top;
    if (Math.abs(ex) <= 0.75 && Math.abs(ey) <= 0.75) return true;
    // A pin the browser could not attach sits where its shift alone puts it. That happens when
    // the element is in a layer of the page that comes after the editor's own element.
    if (Math.abs(at.left - this.tx) < 0.75 && Math.abs(at.top - this.ty) < 0.75) return false;
    // Whatever else is off, such as an element in the middle of an animation, is corrected at rest.
    this.write(this.tx + ex, this.ty + ey);
    return true;
  }
}

/** Keeps pins on their elements. The browser moves them itself where it can (CSS anchors): a script is always a frame behind. */
export class Pins {
  /** The number each named element carries in its `data-lw-pin`, which its anchor name is made from. */
  private names = new Map<Element, number>();
  /** Numbers given back by elements that hold no pin any more, each with its rule already written. */
  private spare: number[] = [];
  /** The highest number given out. */
  private count = 0;
  /** Elements a pin was placed on since the last `sweep`. */
  private used = new Set<Element>();
  /** Where each of them was when a pin was last placed on it, and whether one has moved since the last `sweep`. */
  private readonly boxes = new WeakMap<Element, DOMRect>();
  private moved = false;
  /** Whether a pin was on an element of the page at the last `sweep`, and whether one is now. */
  held = false;
  private holds = false;
  /** Elements the browser would not attach a pin to. */
  private loose = new WeakSet<Element>();
  /** The page's own sheet of rules that give each named element its anchor name. */
  private rules: CSSStyleSheet | null = null;
  /**
   * When something last scrolled. Not 0 to start with: a page that loads fast is younger than the time a scroll takes to
   * settle.
   */
  private scrolledAt = -Infinity;

  /**
   * `mayName` says whether an element of the page may be given a name yet, and `made` is given the shadow root of each new
   * pin.
   */
  constructor(
    private readonly host: HTMLElement,
    private readonly mayName: (element: Element) => boolean,
    private readonly made: (root: ShadowRoot) => void,
  ) {
    // Heard for every scrolling element, not only the page.
    window.addEventListener('scroll', () => (this.scrolledAt = performance.now()), { capture: true, passive: true });
  }

  /** Whether nothing has scrolled for a moment, so that what is measured now is what is on screen. */
  get settled(): boolean {
    return performance.now() - this.scrolledAt > SCROLL_SETTLE_MS;
  }

  /**
   * Makes a pin. `layer` orders pins that overlap; `clipped` hides it when its element is scrolled out of a panel,
   * `stays` keeps it in sight while "Hold to see original" is held, and `laid` is for what covers its element exactly.
   */
  create(layer: number, { clipped = false, stays = false, laid = false } = {}): Pin {
    const el = document.createElement(PIN_TAG);
    el.toggleAttribute(STAYS_ATTR, stays);
    el.style.cssText = `z-index:${layer};display:none;${clipped ? `position-visibility:${VISIBLE};` : ''}`;
    const root = el.attachShadow({ mode: 'open' });
    this.made(root);
    this.host.append(el);
    return new Pin(el, root, laid);
  }

  remove(pin: Pin): void {
    pin.el.remove();
  }

  /** Forgets which elements could not hold a pin: the editor's element has moved, and they may hold one now. */
  retry(): void {
    this.loose = new WeakSet();
  }

  /**
   * Shows a pin at a point of the window, attached to `anchor` when the browser can do that. Unless it is laid over its
   * element, it is moved as far as it takes to be whole in the window.
   */
  place(pin: Pin, anchor: Element | null, x: number, y: number): void {
    pin.show(true);
    this.holds ||= !!anchor;
    const box = anchor?.getBoundingClientRect();
    if (!pin.laid) {
      this.keepWhole(pin, box, x, y);
      x += pin.shift.x;
      y += pin.shift.y;
    }
    const name = anchor && !this.loose.has(anchor) ? this.nameOf(anchor) : null;
    if (anchor && box && name) {
      const was = this.boxes.get(anchor);
      this.moved ||= !was || was.x !== box.x || was.y !== box.y || was.width !== box.width || was.height !== box.height;
      this.boxes.set(anchor, box);
      this.used.add(anchor);
      if (pin.attach(anchor, name, box, x, y, this.settled)) return;
      this.loose.add(anchor);
    }
    pin.free(x, y);
    // One that the browser does not hold to its element is moved by the script alone, on every frame.
    this.moved ||= !!anchor;
  }

  /**
   * What is drawn for something in sight is whole in the window. What is drawn for something that is not goes with it. In
   * the middle of a scroll a pin keeps its place against its element: a script that held it back would be a frame behind.
   */
  private keepWhole(pin: Pin, box: DOMRect | undefined, x: number, y: number): void {
    if (!this.settled) return;
    const { width, height } = pin.el.getBoundingClientRect();
    pin.shift = !box || inWindow(box) ? shiftInto(new DOMRect(x, y, width, height)) : { x: 0, y: 0 };
  }

  /**
   * Call after placing: elements that no pin holds on to any more lose their name. Returns whether anything moved since the
   * last time, so that it may be somewhere else on the next frame too.
   */
  sweep(): boolean {
    for (const [element, number] of this.names) {
      if (this.used.has(element) && element.isConnected && !this.loose.has(element)) continue;
      if (element.getAttribute(PIN_ATTR) === String(number)) element.removeAttribute(PIN_ATTR);
      this.names.delete(element);
      this.spare.push(number);
    }
    this.used.clear();
    const { holds, moved } = this;
    this.held = holds;
    this.holds = this.moved = false;
    return moved;
  }

  /** Whether an animation runs on something that holds an element with a pin, and may move it. */
  get animated(): boolean {
    const moving = document.getAnimations().flatMap(({ playState, effect }) => (playState === 'running' && effect instanceof KeyframeEffect && effect.target) || []);
    return moving.length > 0 && [...this.names.keys()].some((element) => moving.some((target) => target.contains(element)));
  }

  private nameOf(element: Element): string | null {
    if (!NATIVE || !SHEETS || !element.isConnected) return null;
    let number = this.names.get(element);
    if (number === undefined) {
      if (!this.mayName(element)) return null;
      // An element that is not drawn has no place to hold a pin at.
      if (!element.getClientRects().length) return null;
      const spare = this.spare.pop();
      number = spare ?? ++this.count;
      if (spare === undefined) this.rule(number);
      this.names.set(element, number);
    }
    // A page that replaces its style sheets takes the names with them.
    if (this.rules && !document.adoptedStyleSheets.includes(this.rules)) this.adoptRules(this.rules);
    if (element.getAttribute(PIN_ATTR) !== String(number)) element.setAttribute(PIN_ATTR, String(number));
    return anchorName(number);
  }

  /** Writes the rule that gives an element with this number its anchor name. */
  private rule(number: number): void {
    if (!this.rules) {
      this.rules = new CSSStyleSheet();
      this.adoptRules(this.rules);
    }
    this.rules.insertRule(`[${PIN_ATTR}="${number}"] { anchor-name: ${anchorName(number)}; }`);
  }

  private adoptRules(rules: CSSStyleSheet): void {
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, rules];
  }
}
