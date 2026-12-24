/**
 * Explanations of the editor's own buttons, drawn in its own interface rather than left to the
 * browser's `title`, which says one line, late, and never to the keyboard. One is shown after a
 * moment of pointing at a button, and at once when the keyboard brings the button into focus.
 *
 * A button asks for one with `data-explain`, naming what is to be said. What is said is asked for
 * each time it is shown, so it is true at that moment. The editor draws its buttons anew whenever
 * what they show changes: the name is looked up again then (`update`), so a button that is replaced
 * under the pointer, or under the keyboard, keeps its explanation. Nothing in an explanation takes
 * a click or the focus, so pointing at a button never takes the keyboard from text being typed.
 *
 * The editor's buttons are in its shadow root and in the shadow roots of its pins, the children of
 * its element that hold cards on the page. A pointer that goes from one element of such a root to
 * another is heard in that root and nowhere else: seen from outside, it comes from and goes to the
 * same element. So the pointer is heard in each root (`watch`), and on the window for a pointer that
 * comes from the page or leaves for it.
 */

import { escapeAttribute } from './dom.js';

export const EXPLAIN_ATTR = 'data-explain';
/** How long the pointer rests on a button before it is explained. */
const WAIT_MS = 350;
/** Room kept between the explanation, the button and the edges of the window. */
const GAP = 8;

export class Tips {
  /** The explanation itself. It is drawn in the root of the button it explains, with the card that button is on. */
  readonly el: HTMLElement;
  /** The name of what is explained now. */
  private name: string | null = null;
  /** What brought it up. One the keyboard brought up stays while the focus does. */
  private by: 'pointer' | 'keyboard' | null = null;
  /** The name to explain once the pointer has rested on its button for `WAIT_MS`. */
  private waiting: string | null = null;
  private timer = 0;
  /** The button explained now. It is told so, for a screen reader. */
  private button: HTMLElement | null = null;

  /**
   * @param root the editor's shadow root. Its element's children with a shadow root of their own are the pins.
   * @param explain what is said for a name, or null for nothing
   */
  constructor(
    private readonly root: ShadowRoot,
    private readonly explain: (name: string) => Node | null,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'surface tip';
    this.el.id = 'lw-tip';
    this.el.setAttribute('role', 'tooltip');
    this.el.hidden = true;
    window.addEventListener('pointerover', (event) => this.over(event), { capture: true });
    this.watch(root);
    // The focus moving in a pin is heard here as well: a pin is in the slot of this root.
    root.addEventListener('focusin', (event) => this.focused(event));
    root.addEventListener('focusout', (event) => {
      const next = (event as FocusEvent).relatedTarget;
      if (this.by === 'keyboard' && !(next instanceof HTMLElement && next.getAttribute(EXPLAIN_ATTR) === this.name)) this.hide();
    });
  }

  /** Hears the pointer in a shadow root of the editor's: going from one of its elements to another, it is heard nowhere else. */
  watch(root: ShadowRoot): void {
    root.addEventListener('pointerover', (event) => this.over(event as PointerEvent), { capture: true });
  }

  /** Draws the explanation shown now again, after a render that may have replaced its button. */
  update(): void {
    if (this.name) this.draw();
  }

  /** Takes the explanation away, as when the editor is hidden. */
  hide(): void {
    window.clearTimeout(this.timer);
    this.waiting = this.name = this.by = null;
    this.el.hidden = true;
    this.button?.removeAttribute('aria-describedby');
    this.button = null;
  }

  /** Whether an element is in the editor's shadow root or in one of its pins. */
  private ours(element: Element): boolean {
    const root = element.getRootNode();
    return root === this.root || (root instanceof ShadowRoot && root.host.parentNode === this.root.host);
  }

  private over(event: PointerEvent): void {
    if (event.pointerType === 'touch') return;
    const button = event.composedPath().find((target): target is HTMLElement => target instanceof HTMLElement && target.hasAttribute(EXPLAIN_ATTR) && this.ours(target));
    const name = button?.getAttribute(EXPLAIN_ATTR) ?? null;
    if (name && (name === this.name || name === this.waiting)) return;
    // One brought up by the keyboard stays until the keyboard moves on.
    if (!name && this.by === 'keyboard') return;
    window.clearTimeout(this.timer);
    this.waiting = null;
    if (!name || !button) {
      if (this.name) this.hide();
      return;
    }
    // From one explained button to the next, the next is explained at once.
    if (this.name) {
      this.show(name, 'pointer', button);
      return;
    }
    this.waiting = name;
    this.timer = window.setTimeout(() => this.show(name, 'pointer', button), WAIT_MS);
  }

  private focused(event: Event): void {
    // Heard in this root, a focus in a pin seems to be on the pin itself. What has it is first on the path.
    const target = event.composedPath()[0];
    const button = target instanceof HTMLElement ? target.closest<HTMLElement>(`[${EXPLAIN_ATTR}]`) : null;
    // A button that the mouse pressed is in focus too: that one is explained by pointing.
    if (button && this.ours(button) && button.matches(':focus-visible')) this.show(button.getAttribute(EXPLAIN_ATTR) ?? '', 'keyboard', button);
  }

  private show(name: string, by: 'pointer' | 'keyboard', button: HTMLElement): void {
    window.clearTimeout(this.timer);
    this.waiting = null;
    this.name = name;
    this.by = by;
    if (this.button !== button) this.button?.removeAttribute('aria-describedby');
    this.button = button;
    this.draw();
  }

  /**
   * The button to explain: the one that asked, or the one drawn in its place. That is looked for where
   * the one that asked was first, then in the editor's root and in its pins.
   */
  private find(name: string): HTMLElement | null {
    const was = this.button;
    if (was?.isConnected && was.getAttribute(EXPLAIN_ATTR) === name && was.getClientRects().length) return was;
    const selector = `[${EXPLAIN_ATTR}="${escapeAttribute(name)}"]`;
    const pins = [...this.root.host.children].flatMap((child) => (child.shadowRoot ? [child.shadowRoot] : []));
    const first = was?.getRootNode();
    const roots = [this.root, ...pins].sort((one, other) => Number(other === first) - Number(one === first));
    for (const root of roots) {
      const button = root.querySelector<HTMLElement>(selector);
      if (button?.getClientRects().length) return button;
    }
    return null;
  }

  /** Puts what is said now next to the button that asks for it: above it, or below when there is no room. */
  private draw(): void {
    const button = this.name ? this.find(this.name) : null;
    const said = button ? this.explain(this.name ?? '') : null;
    if (!button || !said) {
      this.hide();
      return;
    }
    // In the button's own root: drawn over the card it is on, and found by its id from the button.
    const root = button.getRootNode() as ShadowRoot;
    if (this.el.parentNode !== root) root.append(this.el);
    this.el.replaceChildren(said);
    this.el.hidden = false;
    if (this.button !== button) this.button?.removeAttribute('aria-describedby');
    this.button = button;
    button.setAttribute('aria-describedby', this.el.id);
    // Measured where it has the whole width it may take. Where that is tells where its corner of the
    // window is: in a pin, which is moved by a shift, the corner of the pin.
    this.el.style.left = this.el.style.top = '0px';
    const at = button.getBoundingClientRect();
    const own = this.el.getBoundingClientRect();
    const left = Math.min(Math.max(GAP, at.left + at.width / 2 - own.width / 2), window.innerWidth - own.width - GAP);
    const top = at.top - own.height - GAP >= GAP ? at.top - own.height - GAP : at.bottom + GAP;
    this.el.style.left = `${Math.round(left - own.left)}px`;
    this.el.style.top = `${Math.round(top - own.top)}px`;
  }
}
