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
 */

import { escapeAttribute } from './dom.js';

export const EXPLAIN_ATTR = 'data-explain';
/** How long the pointer rests on a button before it is explained. */
const WAIT_MS = 350;
/** Room kept between the explanation, the button and the edges of the window. */
const GAP = 8;

export class Tips {
  /** The explanation itself, to be put in the editor's interface. */
  readonly el: HTMLElement;
  /** The name of what is explained now. */
  private name: string | null = null;
  /** What brought it up. One the keyboard brought up stays while the focus does. */
  private by: 'pointer' | 'keyboard' | null = null;
  /** The name to explain once the pointer has rested on its button for `WAIT_MS`. */
  private waiting: string | null = null;
  private timer = 0;

  /**
   * @param root the editor's interface, where the buttons are
   * @param explain what is said for a name, or null for nothing
   */
  constructor(
    private readonly root: ShadowRoot,
    private readonly explain: (name: string) => Node | null,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'tip';
    this.el.id = 'lw-tip';
    this.el.setAttribute('role', 'tooltip');
    this.el.hidden = true;
    // Heard on the window, where the pointer going over the page is heard as well.
    window.addEventListener('pointerover', (event) => this.over(event), { capture: true });
    root.addEventListener('focusin', (event) => this.focused(event));
    root.addEventListener('focusout', (event) => {
      const next = (event as FocusEvent).relatedTarget;
      if (this.by === 'keyboard' && !(next instanceof HTMLElement && next.getAttribute(EXPLAIN_ATTR) === this.name)) this.hide();
    });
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
    for (const described of this.root.querySelectorAll(`[aria-describedby="${this.el.id}"]`)) described.removeAttribute('aria-describedby');
  }

  private over(event: PointerEvent): void {
    if (event.pointerType === 'touch') return;
    const button = event.composedPath().find((target): target is HTMLElement => target instanceof HTMLElement && target.hasAttribute(EXPLAIN_ATTR) && target.getRootNode() === this.root);
    const name = button?.getAttribute(EXPLAIN_ATTR) ?? null;
    if (name && (name === this.name || name === this.waiting)) return;
    // One brought up by the keyboard stays until the keyboard moves on.
    if (!name && this.by === 'keyboard') return;
    window.clearTimeout(this.timer);
    this.waiting = null;
    if (!name) {
      if (this.name) this.hide();
      return;
    }
    // From one explained button to the next, the next is explained at once.
    if (this.name) {
      this.show(name, 'pointer');
      return;
    }
    this.waiting = name;
    this.timer = window.setTimeout(() => this.show(name, 'pointer'), WAIT_MS);
  }

  private focused(event: Event): void {
    const button = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>(`[${EXPLAIN_ATTR}]`) : null;
    // A button that the mouse pressed is in focus too: that one is explained by pointing.
    if (button?.matches(':focus-visible')) this.show(button.getAttribute(EXPLAIN_ATTR) ?? '', 'keyboard');
  }

  private show(name: string, by: 'pointer' | 'keyboard'): void {
    window.clearTimeout(this.timer);
    this.waiting = null;
    this.name = name;
    this.by = by;
    this.draw();
  }

  /** Puts what is said now next to the button that asks for it: above it, or below when there is no room. */
  private draw(): void {
    const button = this.name ? this.root.querySelector<HTMLElement>(`[${EXPLAIN_ATTR}="${escapeAttribute(this.name)}"]`) : null;
    const said = button && button.getClientRects().length ? this.explain(this.name ?? '') : null;
    if (!button || !said) {
      this.hide();
      return;
    }
    this.el.replaceChildren(said);
    this.el.hidden = false;
    button.setAttribute('aria-describedby', this.el.id);
    // Measured where it has the whole width it may take.
    this.el.style.left = this.el.style.top = '0px';
    const at = button.getBoundingClientRect();
    const own = this.el.getBoundingClientRect();
    const left = Math.min(Math.max(GAP, at.left + at.width / 2 - own.width / 2), window.innerWidth - own.width - GAP);
    const top = at.top - own.height - GAP >= GAP ? at.top - own.height - GAP : at.bottom + GAP;
    this.el.style.left = `${Math.round(left)}px`;
    this.el.style.top = `${Math.round(top)}px`;
  }
}
