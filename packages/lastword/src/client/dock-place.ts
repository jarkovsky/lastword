import { type Corner, chooseCorner, cornerNow, roomForThree } from './corner.js';
import { Drag, glide } from './drag.js';
import type { Editor } from './editor.js';

/** Where the agent's card sits: in the right corner until the person drags it by its head to the left one or the middle. */
export class DockPlace {
  private readonly drag: Drag;

  constructor(
    private readonly editor: Editor,
    private readonly dock: HTMLElement,
    private readonly head: HTMLElement,
  ) {
    head.addEventListener('pointerdown', (event) => this.onDown(event));
    this.drag = new Drag(dock);
  }

  /** Where the top of the card is while it is in the bottom corner of `side`, else null. */
  topIn(side: 'left' | 'right'): number | null {
    return this.dock.offsetHeight && cornerNow() === side ? this.dock.getBoundingClientRect().top : null;
  }

  /** Puts the card at its place, and says whether it can be moved from there. */
  place(): void {
    const at = cornerNow();
    if (this.dock.dataset.at !== at) this.dock.dataset.at = at;
    const moves = roomForThree();
    this.dock.toggleAttribute('data-moves', moves);
    this.head.title = moves ? 'Drag to move the card along the bottom of the window' : '';
  }

  private onDown(event: PointerEvent): void {
    if (!roomForThree()) return;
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
        const away = (spot: Corner): number => {
          this.dock.dataset.at = spot;
          const rect = this.dock.getBoundingClientRect();
          return Math.abs(rect.left + rect.width / 2 - middle);
        };
        const spots: Corner[] = ['left', 'middle', 'right'];
        const distances = spots.map(away);
        this.move(spots[distances.indexOf(Math.min(...distances))] as Corner, dropped);
      },
    );
  }

  /** Puts the card at one of its places, gliding there from where it was let go. */
  private move(spot: Corner, from: DOMRect): void {
    chooseCorner(spot);
    this.place();
    // The tools take the room the card left, or make room for it.
    this.editor.stage.wake();
    const to = this.dock.getBoundingClientRect();
    if (from.left !== to.left) glide(this.dock, `translateX(${from.left - to.left}px)`);
  }
}
