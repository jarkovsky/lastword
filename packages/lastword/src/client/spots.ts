import { apart, windowBox } from './bounds.js';
import type { Pin, Pins } from './pins.js';

export { apart };

/** How far a card keeps from the part of the page it belongs to, and from the edges of the window. */
const GAP = 10;
const EDGE = 8;
/** The least room under or over its part that a card is fitted into, to scroll inside itself. With less it goes over the part. */
const LEAST_ROOM = 200;
/** The least room a card that grows is content with where it is. With less it looks for another place. */
const ENOUGH_ROOM = 280;

/** Where a card sits against the part of the page it belongs to. */
interface Spot {
  side: 'right' | 'left' | 'below' | 'above' | 'over';
  /** How far it is moved from there: to stay in the window, or to clear the element its part is in. */
  dx: number;
  dy: number;
  /** How tall the card is there, at the most. */
  tall: number;
}

/** What a card is put next to. */
interface Place {
  /** What it is for: it is placed anew for something else. */
  subject: unknown;
  /** What it is held to on the page. */
  anchor: Element | null;
  /** What it keeps clear of. */
  rect: DOMRect;
  /** Whether that fills its line, so that the card can go beside it. */
  wide?: boolean;
  /** The whole element, when `rect` is only what it holds. */
  around?: DOMRect;
  /** What stays in sight first. */
  keep?: DOMRect;
  /** Where its words are, for a card that has to lie over it. */
  words(): DOMRect[];
}

/** What was decided for one part of the interface. */
interface Decided {
  subject: unknown;
  value: unknown;
  /** Where what it was decided for was. */
  rect?: DOMRect;
}

/**
 * Where a label or a card goes beside a part of the page. It is decided when it first shows and whenever the page is at
 * rest: in the middle of a scroll it keeps its side.
 */
export class Spots {
  private readonly decided = new Map<string, Decided>();

  /** @param avoid The box of the agent's card while it is shown, which a card keeps clear of. */
  constructor(
    private readonly pins: Pins,
    private readonly avoid: () => DOMRect | null,
  ) {}

  /** What was decided for `part` about `subject`, decided anew for another subject or when the page is at rest. */
  decide<T>(part: string, subject: unknown, decide: (kept: T | null, was?: DOMRect) => T, rect?: DOMRect): T {
    const known = this.decided.get(part);
    const kept = known?.subject === subject ? known : null;
    if (kept && !this.pins.settled) return kept.value as T;
    const value = decide(kept ? (kept.value as T) : null, kept?.rect);
    this.decided.set(part, { subject, value, rect });
    return value;
  }

  /**
   * Puts a card next to a part of the page: whole in the window, and scrolling inside itself where it is taller than the
   * room there is. It takes the first place that is clear of the agent's card, or else one over that card. Only when there
   * is no room around its part does it lie over it, and then where it hides the fewest words.
   */
  put(part: string, pin: Pin, card: HTMLElement, place: Place): void {
    const { subject, anchor, rect } = place;
    pin.show(true);
    const { width } = pin.el.getBoundingClientRect();
    const height = heightOf(card);
    const spot = this.decide<Spot>(part, subject, (last, was) => this.spotFor(place, width, height, last, !!was && same(was, rect)), rect);
    const tall = Math.min(height, spot.tall);
    const most = height > spot.tall ? `${Math.floor(spot.tall)}px` : '';
    if (card.style.maxHeight !== most) card.style.maxHeight = most;
    card.toggleAttribute('data-short', !!most);
    const at = boxAt(spot, rect, width, tall);
    this.pins.place(pin, anchor, Math.round(at.left), Math.round(at.top));
    arriveFrom(card, at, rect);
  }

  /** @param last Where the card is. @param still Whether its part has not moved since. */
  private spotFor({ rect, wide, around = rect, keep, words }: Place, width: number, height: number, last: Spot | null, still: boolean): Spot {
    const view = windowBox();
    const most = view.height - 2 * EDGE;
    const dock = this.avoid();
    const clear = (spot: Spot): boolean => !dock || apart(boxAt(spot, rect, width, Math.min(height, spot.tall)), dock);
    // The room under something and over it. Beside it there is always the height of the window.
    const under = (from: DOMRect, to = view.height - EDGE): Spot => ({ side: 'below', dx: 0, dy: from.bottom - rect.bottom, tall: to - from.bottom - GAP });
    const over = (from: DOMRect): Spot => ({ side: 'above', dx: 0, dy: from.top - rect.top, tall: from.top - GAP - EDGE });
    // Beside something near the bottom of the window, the card moves up to stay in view.
    const level = Math.max(EDGE, Math.min(rect.top - 4, view.height - Math.min(height, most) - EDGE)) - (rect.top - 4);
    const right = (from: DOMRect): Spot[] => (from.right + GAP + width <= view.width - EDGE ? [{ side: 'right', dx: from.right - rect.right, dy: level, tall: most }] : []);
    const left = (from: DOMRect): Spot[] => (from.left - GAP - width >= EDGE ? [{ side: 'left', dx: from.left - rect.left, dy: level, tall: most }] : []);

    // A card that grows stays on its side for as long as there is enough room: it does not jump away from who types in it.
    // Where it would lie on the element around its part, it stays only while it is whole.
    const stays = !still ? null : last?.side === 'below' ? under(rect) : last?.side === 'above' ? over(rect) : null;
    const enough = (spot: Spot): boolean => spot.tall >= height || (spot.tall >= ENOUGH_ROOM && apart(boxAt(spot, rect, width, spot.tall), around));
    if (stays && !keep && enough(stays) && clear(stays)) return stays;

    const places = [
      ...(keep ? [under(keep), over(keep), ...right(keep), ...left(keep)] : []),
      ...(wide ? right(rect) : []),
      under(rect),
      over(rect),
      // No room under it or over it: next to it, so that what the card is about can still be seen.
      ...right(around),
      ...left(around),
    ].filter((spot) => spot.tall >= Math.min(height, most));
    // A card next to its part can also move up, out of the agent's card's way, and still be next to it.
    const lifted = (spot: Spot): Spot[] => {
      if (!dock || (spot.side !== 'right' && spot.side !== 'left')) return [spot];
      const at = boxAt(spot, rect, width, height);
      const up = dock.top - GAP - at.bottom;
      return up < 0 && at.top + up >= EDGE ? [spot, { ...spot, dy: spot.dy + up }] : [spot];
    };
    const found = places.flatMap(lifted).find(clear) ?? places[0];
    if (found) return found;

    // The card is taller than any room there is: it is fitted into the most of it.
    const short = [under(rect, dock ? Math.min(dock.top - GAP, view.height - EDGE) : undefined), over(rect), under(rect)].filter((spot) => spot.tall >= LEAST_ROOM);
    const fitted = short.filter(clear).sort((one, other) => other.tall - one.tall)[0] ?? short[0];
    if (fitted) return fitted;

    // Something taller than the window has no room around it: the card lies on its corner, or where it hides fewer words.
    const tall = Math.min(height, most);
    // A version has other words: a card on one that is flipped stays where it lies, for as long as that is in the window.
    if (keep && last?.side === 'over' && whole(boxAt(last, rect, width, tall), view)) return last;
    const lines = words();
    const lefts = [rect.right - width - 12, view.width - width - EDGE, EDGE].map((x) => Math.max(EDGE, Math.min(x, view.width - width - EDGE)));
    const tops = [rect.top + 12, view.height - tall - EDGE, EDGE].map((y) => Math.max(EDGE, Math.min(y, view.height - tall - EDGE)));
    const corners = tops.flatMap((y) => lefts.map((x) => ({ spot: { side: 'over' as const, dx: x - rect.left, dy: y - rect.top, tall: most }, hides: hidden(new DOMRect(x, y, width, tall), lines) })));
    return corners.reduce((best, one) => (one.hides < best.hides ? one : best)).spot;
  }
}

/** Where a card is at a spot next to `rect`. */
function boxAt(spot: Spot, rect: DOMRect, width: number, tall: number): DOMRect {
  const along = Math.max(EDGE, Math.min(rect.left - 4, windowBox().width - width - EDGE));
  const x = { right: rect.right + GAP, left: rect.left - GAP - width, below: along, above: along, over: rect.left }[spot.side];
  const y = { right: rect.top - 4, left: rect.top - 4, below: rect.bottom + GAP, above: rect.top - tall - GAP, over: rect.top }[spot.side];
  return new DOMRect(x + spot.dx, y + spot.dy, width, tall);
}

const whole = (box: DOMRect, view: DOMRect): boolean => box.left >= EDGE && box.top >= EDGE && box.right <= view.width - EDGE && box.bottom <= view.height - EDGE;

/** How tall a card is with nothing to hold it: what its list hides for want of room is added. */
function heightOf(card: HTMLElement): number {
  const list = card.querySelector<HTMLElement>('.items');
  if (!list) return Math.max(card.scrollHeight, card.offsetHeight);
  const most = parseFloat(getComputedStyle(list).maxHeight) || Infinity;
  return card.offsetHeight + Math.max(0, Math.min(list.scrollHeight, most) - list.offsetHeight);
}

/** How much of the words, in square pixels, a box hides. */
const hidden = (box: DOMRect, lines: DOMRect[]): number =>
  lines.reduce((sum, line) => sum + Math.max(0, Math.min(box.right, line.right) - Math.max(box.left, line.left)) * Math.max(0, Math.min(box.bottom, line.bottom) - Math.max(box.top, line.top)), 0);

const same = (one: DOMRect, other: DOMRect): boolean =>
  Math.abs(one.left - other.left) < 1 && Math.abs(one.top - other.top) < 1 && Math.abs(one.width - other.width) < 1 && Math.abs(one.height - other.height) < 1;

/**
 * Makes a card grow, as it comes in, from its own point nearest the middle of what it belongs to. `box` is where it is
 * put: reading the card now would make the browser lay out the page again on every frame.
 */
function arriveFrom(card: HTMLElement, box: DOMRect, from: DOMRect): void {
  const x = Math.round(Math.min(Math.max(from.left + from.width / 2 - box.left, 0), Math.round(box.width)));
  const y = Math.round(Math.min(Math.max(from.top + from.height / 2 - box.top, 0), Math.round(box.height)));
  const origin = `${x}px ${y}px`;
  if (card.style.transformOrigin !== origin) card.style.transformOrigin = origin;
}
