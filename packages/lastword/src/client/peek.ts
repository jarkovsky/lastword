import type { Look } from '../shared/protocol.js';
import { button, glyph, h } from './build.js';
import { PEEK_ATTR, STAYS_ATTR, VEILED_ATTR } from './dom.js';
import { groundOf, lookElement } from './look.js';
import type { Pin, Pins } from './pins.js';
import type { Before } from './session.js';

/** The edge of a picture of a version: where it ends, over what is around the element. */
const EDGE = '0 0 0 1px rgba(24,24,27,.3), 0 10px 30px rgba(24,24,27,.22)';

/**
 * "Hold to see before", on the card of a change: the page shows how it was for as long as the button is held,
 * and the editor holds still meanwhile. What a note changed is shown with a picture of how its element looked
 * before, laid over that element.
 */
export class Peek {
  /** Ends the hold that is going on: the page shows how it was, and the editor holds still. */
  private ending: ((redraw?: boolean) => void) | null = null;
  /** Holds the picture of how an element looked before the agent's change, over that element. */
  private readonly lookPin: Pin;
  private readonly lookBox = h('div');
  /** The element whose earlier look is being shown: it is not drawn meanwhile. */
  private looking: HTMLElement | null = null;
  /** Pictures made ready to show, so that a press shows one at once. */
  private pictures = new WeakMap<Look, HTMLElement>();

  /**
   * @param card The card the buttons are on, and `cardPin` its pin.
   * @param host The editor's element, which says while a button is held, so that the rest of what the editor drew steps back.
   * @param redraw Draws what changed while a button was held.
   */
  constructor(
    private readonly pins: Pins,
    private readonly card: HTMLElement,
    private readonly cardPin: Pin,
    private readonly host: HTMLElement,
    private readonly redraw: () => void,
  ) {
    // Under everything else the editor draws: the picture stands where the element is.
    this.lookPin = pins.create(0, true);
    this.lookPin.root.append(this.lookBox);
    // While a button is held, these two stay in sight and the rest steps back.
    cardPin.el.setAttribute(STAYS_ATTR, '');
    this.lookPin.el.setAttribute(STAYS_ATTR, '');
  }

  /** Whether a button is held: nothing the editor drew is drawn again or put somewhere else meanwhile. */
  get held(): boolean {
    return !!this.ending;
  }

  /** Lets go of a button that is held. `redraw` false leaves drawing what changed meanwhile to the caller. */
  end(redraw?: boolean): void {
    this.ending?.(redraw);
  }

  /**
   * The button. Held, not switched, so that the page is never left showing what is no longer there. It is held
   * with the mouse, or with Space or Enter while it has the keyboard. `show` puts how it was on the page and
   * returns what puts it back, or null when there is nothing to show.
   */
  holdToSee(show: () => (() => void) | null): HTMLButtonElement {
    const held = button('Hold to see before', () => undefined, '', [glyph('eye')]);
    held.addEventListener('mousedown', (event) => {
      if (event.button === 0) this.peek(held, show, 'mouse');
    });
    held.addEventListener('keydown', (event) => {
      if ((event.key !== ' ' && event.key !== 'Enter') || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
      // Pressing it does nothing by itself: what it does lasts for as long as the key is down.
      event.preventDefault();
      this.peek(held, show, event.key);
    });
    return held;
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
    if (this.ending) return;
    const undo = show();
    if (undo) this.hold(held, by, undo);
  }

  /**
   * Makes way for the page for as long as `by`, the mouse or a key, is held: the card stays where it is and steps
   * back but for `held`, and the rest of what the editor drew steps back. `undo` is done when it is let go, and
   * `held` losing the keyboard lets go as well.
   */
  hold(held: HTMLElement, by: string, undo: () => void = () => undefined): void {
    if (this.ending) return;
    // Where the card is now is where it stays, whatever the page does under it: it no longer follows its element.
    const at = this.card.getBoundingClientRect();
    if (this.cardPin.shown) this.cardPin.free(at.left, at.top);
    this.card.classList.add('peeking');
    held.classList.add('held');
    this.host.setAttribute(PEEK_ATTR, '');
    const listening = new AbortController();
    const end = (redraw = true): void => {
      if (this.ending !== end) return;
      this.ending = null;
      listening.abort();
      undo();
      held.classList.remove('held');
      this.card.classList.remove('peeking');
      this.host.removeAttribute(PEEK_ATTR);
      // What changed meanwhile is drawn now, and everything goes to its place again.
      if (redraw) this.redraw();
    };
    const release = (): void => end();
    // A release outside the window may never be heard of: a pointer that moves with no button down was let go.
    const moved = (event: PointerEvent): void => {
      if (!(event.buttons & 1)) end();
    };
    const up = (event: KeyboardEvent): void => {
      if (event.key === by) end();
    };
    this.ending = end;
    const heard = { capture: true, signal: listening.signal };
    if (by === 'mouse') {
      window.addEventListener('mouseup', release, heard);
      window.addEventListener('pointercancel', release, heard);
      window.addEventListener('pointermove', moved, heard);
    } else {
      window.addEventListener('keyup', up, heard);
      held.addEventListener('blur', release, { signal: listening.signal });
    }
    window.addEventListener('blur', release, { signal: listening.signal });
  }

  /** Makes the picture of how an element looked ready to show, so that a press shows it at once. */
  ready(look: Look): void {
    this.pictureFor(look);
  }

  /** The element that shows a picture. Made once, so that showing it again takes no time. */
  private pictureFor(look: Look): HTMLElement {
    let made = this.pictures.get(look);
    if (!made) this.pictures.set(look, (made = lookElement(look)));
    return made;
  }

  /**
   * Lays the picture of how an element looked before the agent's change over that element, which is
   * not drawn meanwhile. Null takes the picture away. Nothing of the page is moved or replaced for it.
   * `edged` draws its edge: a version of an element may be larger or smaller than the element, and lies
   * over what is around it at its own size. Returns whether the picture is shown.
   */
  showBefore(was: Pick<Before, 'look' | 'block'> | null, edged = false): boolean {
    // Already there, as it is drawn again with the card: nothing is laid again.
    const shown = this.lookBox.firstElementChild;
    if (was && this.looking === was.block && shown && shown === this.pictures.get(was.look) && !!(shown as HTMLElement).style.boxShadow === edged) return true;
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
    picture.style.boxShadow = edged ? EDGE : '';
    this.lookBox.replaceChildren(picture);
    was.block.setAttribute(VEILED_ATTR, '');
    this.looking = was.block;
    this.pins.place(this.lookPin, was.block, box.left, box.top);
    return true;
  }

  /**
   * Keeps the picture over its element, once a frame. While a button is held it is not placed again, but
   * a picture whose element went away goes with it.
   */
  place(): void {
    if (!this.looking) return;
    if (this.held) {
      if (!this.looking.isConnected) this.showBefore(null);
      return;
    }
    const rect = this.looking.isConnected ? this.looking.getBoundingClientRect() : null;
    if (rect?.width && rect.height) this.pins.place(this.lookPin, this.looking, rect.left, rect.top);
    else this.showBefore(null);
  }
}
