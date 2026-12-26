import { Drag, glide } from './drag.js';
import type { Editor } from './editor.js';
import { thisBrowser } from './storage.js';

/** Where the agent's card sits on the bottom edge of the window. */
type DockSpot = 'left' | 'middle' | 'right';

/**
 * How wide a window has to be for three places on its bottom edge: room for the card, 372 pixels wide (`.dock` in the
 * styles), in both corners at once. A narrower one, such as a phone's, has the right corner and nothing to drag.
 */
const ROOM_FOR_THREE = 2 * 372 + 3 * 12;

/** Where the agent's card sits: in the right corner until the person drags it by its head to the left one or the middle. */
export class DockPlace {
  /** Where the person put it. A window too narrow for three places has it in the right corner all the same. */
  private spot: DockSpot = 'right';
  private readonly drag: Drag;

  constructor(
    private readonly editor: Editor,
    private readonly dock: HTMLElement,
    private readonly head: HTMLElement,
  ) {
    const kept = thisBrowser.recall('card');
    if (kept === 'left' || kept === 'middle') this.spot = kept;
    head.addEventListener('pointerdown', (event) => this.onDown(event));
    this.drag = new Drag(dock);
  }

  private roomForThree(): boolean {
    return document.documentElement.clientWidth >= ROOM_FOR_THREE;
  }

  /** Where the card is in this window. */
  at(): DockSpot {
    return this.roomForThree() ? this.spot : 'right';
  }

  /** Where the top of the card is while it is in the bottom corner of `side`, else null. */
  topIn(side: 'left' | 'right'): number | null {
    return this.dock.offsetHeight && this.at() === side ? this.dock.getBoundingClientRect().top : null;
  }

  /** Puts the card at its place, and says whether it can be moved from there. */
  place(): void {
    const at = this.at();
    if (this.dock.dataset.at !== at) this.dock.dataset.at = at;
    const moves = this.roomForThree();
    this.dock.toggleAttribute('data-moves', moves);
    this.head.title = moves ? 'Drag to move the card along the bottom of the window' : '';
  }

  private onDown(event: PointerEvent): void {
    if (!this.roomForThree()) return;
    this.drag.follow(
      event,
      (x) => (this.dock.style.transform = `translateX(${Math.round(x)}px)`),
      () => {
        this.dock.classList.remove('dragging');
        const dropped = this.dock.getBoundingClientRect();
        this.dock.style.transform = '';
        // Hidden in the middle of the drag: it stays where it was.
        if (!this.editor.open || !dropped.width) return;
        // Each place is measured as the styles put it, and the one whose middle is nearest wins.
        const middle = dropped.left + dropped.width / 2;
        const away = (spot: DockSpot): number => {
          this.dock.dataset.at = spot;
          const rect = this.dock.getBoundingClientRect();
          return Math.abs(rect.left + rect.width / 2 - middle);
        };
        const spots: DockSpot[] = ['left', 'middle', 'right'];
        const distances = spots.map(away);
        this.move(spots[distances.indexOf(Math.min(...distances))] as DockSpot, dropped);
      },
    );
  }

  /** Puts the card at one of its places, gliding there from where it was let go. */
  private move(spot: DockSpot, from: DOMRect): void {
    this.spot = spot;
    thisBrowser.remember('card', spot === 'right' ? null : spot);
    this.place();
    // The tools take the room the card left, or make room for it.
    this.editor.stage.wake();
    const to = this.dock.getBoundingClientRect();
    if (from.left !== to.left) glide(this.dock, `translateX(${from.left - to.left}px)`);
  }
}
