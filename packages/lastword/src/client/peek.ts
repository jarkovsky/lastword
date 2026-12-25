import type { Look } from '../shared/protocol.js';
import { button, glyph, h } from './build.js';
import { originalKey, showsOriginal } from './choices.js';
import { PEEK_ATTR, STAYS_ATTR, VEILED_ATTR } from './dom.js';
import type { Editor } from './editor.js';
import { whenReleased } from './held.js';
import { groundOf, lookElement } from './look.js';
import type { Pin } from './pins.js';
import type { Before } from './session.js';
import type { Part } from './stage.js';

/** The edge of a picture of a version: where it ends, over what is around the element. */
const EDGE = '0 0 0 1px rgba(24,24,27,.3), 0 10px 30px rgba(24,24,27,.22)';

/**
 * Showing the page as it was for as long as a button of a card is held, while the editor holds still. What a note
 * changed is shown with a picture of how its element looked before, laid over that element.
 */
export class Peek implements Part {
  /** Ends the hold that is going on. */
  private ending: ((redraw?: boolean) => void) | null = null;
  private readonly lookPin: Pin;
  private readonly lookBox = h('div');
  /** The element whose earlier look is being shown: it is not drawn meanwhile. */
  private looking: HTMLElement | null = null;
  /** What each button puts on the page while it is held. */
  private readonly shows = new WeakMap<HTMLElement, () => (() => void) | null>();
  /** Pictures made ready to show, so that a press shows one at once. */
  private readonly pictures = new WeakMap<Look, HTMLElement>();

  constructor(private readonly editor: Editor) {
    // Under everything else the editor draws: the picture stands where the element is.
    this.lookPin = editor.stage.pins.create(0, true);
    this.lookPin.root.append(this.lookBox);
    // While a button is held, these two stay in sight and the rest steps back.
    for (const pin of [editor.popover.pin, this.lookPin]) pin.el.setAttribute(STAYS_ATTR, '');
  }

  get held(): boolean {
    return !!this.ending;
  }

  /** Lets go of a button that is held. `redraw` false leaves drawing what changed meanwhile to the caller. */
  end(redraw?: boolean): void {
    this.ending?.(redraw);
  }

  /**
   * The button. It is held, not switched, so that the page is never left showing what is no longer there. `show` puts
   * how it was on the page and returns what puts it back, or null when there is nothing to show.
   */
  holdToSee(show: () => (() => void) | null): HTMLButtonElement {
    const held = button('Hold to see original', () => undefined, '', [glyph('eye')]);
    held.append(originalKey());
    this.shows.set(held, show);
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

  /** The key O does what the button on the card does. Returns whether it was used. */
  key(event: KeyboardEvent): boolean {
    const held = showsOriginal(event) ? this.editor.popover.el.querySelector<HTMLButtonElement>('.peek .btn') : null;
    const show = held && this.shows.get(held);
    if (!held || !show) return false;
    if (!event.repeat) this.peek(held, show, event.key);
    return true;
  }

  private peek(held: HTMLButtonElement, show: () => (() => void) | null, by: string): void {
    if (this.ending) return;
    const undo = show();
    if (undo) this.hold(held, by, undo);
  }

  /**
   * The card makes way for the page, but for `held`, for as long as `by`, the mouse or a key, is held. Nothing the
   * editor drew is drawn again or put somewhere else meanwhile. `undo` is done when it is let go.
   */
  hold(held: HTMLElement, by: string, undo: () => void = () => undefined): void {
    if (this.ending) return;
    const { popover, stage } = this.editor;
    // The card no longer follows its element, which may take more room or less: it stays where it is now.
    const at = popover.el.getBoundingClientRect();
    if (popover.pin.shown) popover.pin.free(at.left, at.top);
    popover.el.classList.add('peeking');
    held.classList.add('held');
    stage.host.setAttribute(PEEK_ATTR, '');
    stage.hold = this;
    const end = (redraw = true): void => {
      if (this.ending !== end) return;
      this.ending = stage.hold = null;
      stopListening();
      undo();
      held.classList.remove('held');
      popover.el.classList.remove('peeking');
      stage.host.removeAttribute(PEEK_ATTR);
      if (redraw) stage.render();
    };
    const stopListening = whenReleased(by, () => end(), held);
    this.ending = end;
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
   * Lays the picture of how an element looked over that element, which is not drawn meanwhile. Null takes it away.
   * `edged` draws its edge: a version may be larger or smaller than the element. Returns whether the picture is shown.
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
    this.editor.stage.pins.place(this.lookPin, was.block, box.left, box.top);
    return true;
  }

  /** Keeps the picture over its element. While a button is held it only goes when its element does. */
  place(): void {
    if (!this.looking) return;
    if (this.held) {
      if (!this.looking.isConnected) this.showBefore(null);
      return;
    }
    const rect = this.looking.isConnected ? this.looking.getBoundingClientRect() : null;
    if (rect?.width && rect.height) this.editor.stage.pins.place(this.lookPin, this.looking, rect.left, rect.top);
    else this.showBefore(null);
  }
}
