/** Where a card sits against the part of the page it belongs to. */
interface Spot {
  side: 'right' | 'left' | 'below' | 'above' | 'over';
  /** For a card beside or over its part: how far it is moved to stay in the window, or to clear the element its part is in. */
  dx: number;
  dy: number;
}

/**
 * Where the editor puts what it draws beside a part of the page: a label over or under it, a card next to it.
 * Each is decided when it first shows for its subject and again whenever the page is at rest, never in the
 * middle of a scroll: until then it keeps its side and moves with its element.
 */
export class Spots {
  private decided = new Map<string, { subject: unknown; value: unknown }>();

  /**
   * @param settled Whether the page is at rest.
   * @param avoid The box of the agent's card while it is shown, which a card keeps clear of.
   */
  constructor(
    private readonly settled: () => boolean,
    private readonly avoid: () => DOMRect | null,
  ) {}

  /** What was decided for `part` about `subject`, decided anew for another subject or when the page is at rest. */
  decide<T>(part: string, subject: unknown, decide: () => T): T {
    const kept = this.decided.get(part);
    if (kept && kept.subject === subject && !this.settled()) return kept.value as T;
    const value = decide();
    this.decided.set(part, { subject, value });
    return value;
  }

  /**
   * Where a card that belongs to a part of the page goes: beside it when that part fills its line and
   * there is room, so that what stands above and below it can still be read; else under it or over it;
   * else next to it, on either side; and on it only when there is no room around it at all.
   * Of those places, the first that keeps clear of the agent's card on the bottom edge is taken, and a card
   * next to its part moves up for it. When none does, the card lies over the agent's card rather than over
   * what it is about.
   * `around` is the box a card next to its part keeps clear of: the element, when `rect` is only what it holds.
   * `keep` is what the card is to leave in sight before all else, such as versions of an element being compared:
   * the places under it, over it and next to it come first, and the others only when none of those is free.
   */
  beside(
    part: string,
    subject: unknown,
    rect: DOMRect,
    box: DOMRect,
    wide: boolean,
    around: DOMRect = rect,
    keep?: DOMRect,
  ): { left: number; top: number } {
    const gap = 10;
    const edge = 8;
    const width = window.innerWidth;
    const height = window.innerHeight;
    const at = (spot: Spot): { left: number; top: number } => {
      if (spot.side === 'right') return { left: rect.right + spot.dx + gap, top: rect.top - 4 + spot.dy };
      if (spot.side === 'left') return { left: rect.left + spot.dx - gap - box.width, top: rect.top - 4 + spot.dy };
      if (spot.side === 'over') return { left: rect.left + spot.dx, top: rect.top + spot.dy };
      const left = Math.min(Math.max(edge, rect.left - 4), width - box.width - edge);
      return { left, top: (spot.side === 'above' ? rect.top - box.height - gap : rect.bottom + gap) + spot.dy };
    };
    const spot = this.decide(part, subject, (): Spot => {
      const lowest = Math.max(edge, height - box.height - edge);
      const farthest = Math.max(edge, width - box.width - edge);
      // Beside something near the bottom of the window, the card moves up to stay in view.
      const level = Math.min(Math.max(rect.top - 4, edge), lowest) - (rect.top - 4);
      const places: Spot[] = [];
      if (keep) {
        if (keep.bottom + gap + box.height <= height - edge) places.push({ side: 'below', dx: 0, dy: keep.bottom - rect.bottom });
        if (keep.top - gap - box.height >= edge) places.push({ side: 'above', dx: 0, dy: keep.top - rect.top });
        if (keep.right + gap + box.width <= width - edge) places.push({ side: 'right', dx: keep.right - rect.right, dy: level });
        if (keep.left - gap - box.width >= edge) places.push({ side: 'left', dx: keep.left - rect.left, dy: level });
      }
      if (wide && rect.right + gap + box.width <= width - edge) places.push({ side: 'right', dx: 0, dy: level });
      if (rect.bottom + gap + box.height <= height - edge) places.push({ side: 'below', dx: 0, dy: 0 });
      if (rect.top - gap - box.height >= edge) places.push({ side: 'above', dx: 0, dy: 0 });
      // No room under it or over it: next to it, so that what the card is about can still be seen.
      if (around.right + gap + box.width <= width - edge) places.push({ side: 'right', dx: around.right - rect.right, dy: level });
      if (around.left - gap - box.width >= edge) places.push({ side: 'left', dx: around.left - rect.left, dy: level });
      const dock = this.avoid();
      const clear = (spot: Spot): boolean => {
        if (!dock) return true;
        const { left, top } = at(spot);
        return left + box.width <= dock.left || left >= dock.right || top + box.height <= dock.top || top >= dock.bottom;
      };
      // A card next to its part can also move up, out of the agent's card's way, and still be next to it.
      const lifted = (spot: Spot): Spot[] => {
        if (!dock || (spot.side !== 'right' && spot.side !== 'left')) return [spot];
        const up = dock.top - gap - box.height - at(spot).top;
        return up < 0 && at(spot).top + up >= edge ? [spot, { ...spot, dy: spot.dy + up }] : [spot];
      };
      const found = places.flatMap(lifted).find(clear) ?? places[0];
      if (found) return found;
      // Something taller than the window has no room around it: the card lies on its corner.
      const left = Math.min(Math.max(rect.right - box.width - 12, edge), farthest);
      const top = Math.min(Math.max(rect.top + 12, edge), lowest);
      return { side: 'over', dx: left - rect.left, dy: top - rect.top };
    });
    return at(spot);
  }
}

/** Whether two boxes have no part in common. */
export const apart = (one: DOMRect, other: DOMRect): boolean => one.right <= other.left || one.left >= other.right || one.bottom <= other.top || one.top >= other.bottom;

/**
 * Makes a card grow, as it comes in, from its own point nearest the middle of what it belongs to. `box` is its pin,
 * measured before it was placed: reading the card now would make the browser lay out the page again on every frame.
 */
export function arriveFrom(card: HTMLElement, at: { left: number; top: number }, from: DOMRect, box: DOMRect): void {
  const x = Math.round(Math.min(Math.max(from.left + from.width / 2 - at.left, 0), Math.round(box.width)));
  const y = Math.round(Math.min(Math.max(from.top + from.height / 2 - at.top, 0), Math.round(box.height)));
  const origin = `${x}px ${y}px`;
  if (card.style.transformOrigin !== origin) card.style.transformOrigin = origin;
}
