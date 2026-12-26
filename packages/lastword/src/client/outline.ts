import { h } from './build.js';
import type { Pin, Pins } from './pins.js';

/** How far outside the box of its element an outline is drawn. */
const AWAY = 4;

/** The line around an element. Every outline is the same box, so that picking what the pointer is over moves nothing. */
export class Outline {
  readonly el;
  private readonly pin: Pin;

  constructor(
    private readonly pins: Pins,
    layer: number,
    look: string,
  ) {
    this.el = h('div', { class: `outline ${look}` });
    this.pin = pins.create(layer, { clipped: true });
    this.pin.root.append(this.el);
  }

  /** Draws it around an element and returns the element's box. Without an element that is on the page, it goes. */
  around(element: Element | null | undefined): DOMRect | null {
    const rect = element?.isConnected ? element.getBoundingClientRect() : null;
    if (!element || !rect?.width || !rect.height) {
      this.pin.show(false);
      return null;
    }
    const size = { width: `${Math.round(rect.width + 2 * AWAY)}px`, height: `${Math.round(rect.height + 2 * AWAY)}px` };
    // Written only when it changes: this runs on every frame.
    if (this.el.style.width !== size.width || this.el.style.height !== size.height) Object.assign(this.el.style, size);
    this.pins.place(this.pin, element, rect.left - AWAY, rect.top - AWAY);
    return rect;
  }
}
