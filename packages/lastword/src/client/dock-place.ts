import { Drag, glide } from './drag.js';

/** Where the agent's card sits on the bottom edge of the window. */
type DockSpot = 'left' | 'middle' | 'right';

/**
 * How wide a window has to be for the agent's card to have three places on its bottom edge: room for the card
 * in both corners at once, with a margin at each side and between them. The card is 372 pixels wide (`.dock` in
 * the styles). A narrower window, such as a phone's, has one place for it, the right corner, and nothing to drag.
 */
const ROOM_FOR_THREE = 2 * 372 + 3 * 12;

/** Where this browser remembers the place the card was dragged to. */
const STORED = 'lastword:card';

/**
 * Where the agent's card sits on the bottom edge of the window: in the right corner until the person drags it
 * by its head to the left corner or the middle. A press on the head that moves is a drag: the card follows the
 * pointer along the bottom edge, and when it is let go it settles at the nearest of its three places. A press
 * that stays put is the click it was.
 */
export class DockPlace {
  /** Where the person put the agent's card. In a window too narrow for three places it is in the right corner all the same. */
  private spot: DockSpot = 'right';
  private readonly drag: Drag;

  /**
   * @param dock The agent's card.
   * @param head Its first line, by which it is moved.
   * @param shown Whether the card is in sight.
   * @param moved Called when the card has gone to another place, so that what keeps clear of it follows.
   */
  constructor(
    private readonly dock: HTMLElement,
    private readonly head: HTMLElement,
    private readonly shown: () => boolean,
    private readonly moved: () => void,
  ) {
    head.addEventListener('pointerdown', (event) => this.onDockDown(event));
    this.drag = new Drag(dock);
  }

  /** Puts the card where the person last put it in this browser. Throws where storage is blocked. */
  restore(): void {
    const card = localStorage.getItem(STORED);
    if (card === 'left' || card === 'middle') this.spot = card;
  }

  /** Whether this window is wide enough for the agent's card to have three places, and so to be moved. */
  private roomForThree(): boolean {
    return document.documentElement.clientWidth >= ROOM_FOR_THREE;
  }

  /** Where the agent's card is in this window: where the person put it, or the right corner when there is no other place. */
  at(): DockSpot {
    return this.roomForThree() ? this.spot : 'right';
  }

  /** Where the top of the agent's card is while it is drawn in the bottom corner of `side`, else null. */
  topIn(side: 'left' | 'right'): number | null {
    return this.dock.offsetHeight && this.at() === side ? this.dock.getBoundingClientRect().top : null;
  }

  /** Puts the agent's card at its place on the bottom edge, and says whether it can be moved from there. */
  place(): void {
    const at = this.at();
    if (this.dock.dataset.at !== at) this.dock.dataset.at = at;
    const moves = this.roomForThree();
    this.dock.toggleAttribute('data-moves', moves);
    this.head.title = moves ? 'Drag to move the card along the bottom of the window' : '';
  }

  private onDockDown(event: PointerEvent): void {
    if (!this.roomForThree()) return;
    this.drag.follow(
      event,
      // Along the bottom edge.
      (x) => (this.dock.style.transform = `translateX(${Math.round(x)}px)`),
      () => {
        this.dock.classList.remove('dragging');
        const dropped = this.dock.getBoundingClientRect();
        this.dock.style.transform = '';
        // Hidden in the middle of the drag: it stays where it was.
        if (!this.shown() || !dropped.width) return;
        // Each place is measured as the styles put it, and the one whose middle is nearest wins.
        const middle = dropped.left + dropped.width / 2;
        const away = (spot: DockSpot): number => {
          this.dock.dataset.at = spot;
          const rect = this.dock.getBoundingClientRect();
          return Math.abs(rect.left + rect.width / 2 - middle);
        };
        const spots: DockSpot[] = ['left', 'middle', 'right'];
        const distances = spots.map(away);
        this.moveDock(spots[distances.indexOf(Math.min(...distances))] as DockSpot, dropped);
      },
    );
  }

  /** Puts the agent's card at one of its places, gliding there from where it was let go, and remembers it in this browser. */
  private moveDock(spot: DockSpot, from: DOMRect): void {
    this.spot = spot;
    try {
      if (spot === 'right') localStorage.removeItem(STORED);
      else localStorage.setItem(STORED, spot);
    } catch {
      // Not remembered across reloads, nothing else is lost.
    }
    this.place();
    // The tools take the room the card left, or make room for it.
    this.moved();
    const to = this.dock.getBoundingClientRect();
    if (from.left !== to.left) glide(this.dock, `translateX(${from.left - to.left}px)`);
  }
}
