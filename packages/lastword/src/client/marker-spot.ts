import { inUi } from './dom.js';

/** A marker's height, and its width with one glyph (`.marker` in `styles.ts`). */
export const MARKER_SIZE = 22;
/** How wide a marker is with the spinner or the tick beside its glyph. */
const WIDE_MARKER = 38;
/** How far a marker keeps from the words before it and from the edges of the window. */
const GAP = 4;

/** A place for a marker: past the end of the last line, over the end of the first, under the end of the last, or on an edge of a box. */
export interface Spot {
  at: 'after' | 'over' | 'under' | 'top' | 'bottom' | 'corner';
  left: number;
  top: number;
}

/**
 * Where a marker `wide` pixels wide hides none of the words it marks, the best place first: past the end of their last
 * line where there is room, over the end of the first, under the end of the last. On a box of blocks: its top edge, its
 * bottom one, or the other end of that.
 */
export function markerSpots(element: Element, nodes: Node[], wide: number): Spot[] {
  const width = document.documentElement.clientWidth;
  const spot = (at: Spot['at'], left: number, top: number): Spot => ({ at, left: Math.round(Math.max(GAP, Math.min(left, width - wide - GAP))), top: Math.round(top) });
  const block = element.isConnected ? element.getBoundingClientRect() : null;
  const onEdge = (box: DOMRect): Spot[] => {
    const end = box.right - wide - 10;
    const low = box.bottom - MARKER_SIZE / 2;
    return [spot('top', end, box.top - MARKER_SIZE / 2), spot('bottom', end, low), spot('corner', box.left + 10, low)];
  };
  if (block?.width && nodes.some((node) => node instanceof HTMLElement && holdsBlocks(node))) return onEdge(block);
  const range = document.createRange();
  const rects = nodes.flatMap((node) => {
    if (!node.isConnected) return [];
    range.selectNodeContents(node);
    return [...range.getClientRects()].filter((rect) => rect.width && rect.height);
  });
  // Nothing of it is drawn as text, such as an image: it is marked like a box.
  if (!rects.length) return block?.width ? onEdge(block) : [];

  const last = lineOf(rects, rects.reduce((low, rect) => (rect.bottom > low.bottom + 0.5 ? rect : low)));
  const first = lineOf(rects, rects.reduce((upper, rect) => (rect.top < upper.top - 0.5 ? rect : upper)));
  const spots = [spot('over', first.right - wide, first.top - MARKER_SIZE - 2), spot('under', last.right - wide, last.bottom + 2)];
  // Room is kept for the spinner or the tick beside its glyph, so that it stays put when it widens.
  if (last.right + GAP + Math.max(wide, WIDE_MARKER) <= roomAfter(element, block, last)) {
    // Beside its line it hides nothing, wherever it is held: a line at the very top of the window keeps it.
    const seen = last.bottom > 0 && last.top < window.innerHeight;
    const level = (last.top + last.bottom) / 2 - MARKER_SIZE / 2;
    spots.unshift(spot('after', last.right + GAP, seen ? Math.max(GAP, Math.min(level, window.innerHeight - MARKER_SIZE - GAP)) : level));
  }
  return spots;
}

/** How far there is room past a line: to the edge of what the element is in, a card's padding or a column's margin, or to what comes next on that line. */
function roomAfter(element: Element, block: DOMRect | null, line: Line): number {
  const width = document.documentElement.clientWidth;
  const around = block && element.parentElement?.getBoundingClientRect();
  const next = element.nextElementSibling?.getBoundingClientRect();
  const beside = !!next?.width && next.left >= line.right && next.top < line.bottom && next.bottom > line.top;
  return Math.min(width - GAP, Math.max(block?.right ?? 0, around?.right ?? 0) || width, beside ? next.left : Infinity);
}

interface Line {
  right: number;
  top: number;
  bottom: number;
}

/** The line that a box of text is on: the boxes whose middle lies within its height. */
function lineOf(rects: DOMRect[], of: DOMRect): Line {
  const on = rects.filter((rect) => rect.top + rect.height / 2 > of.top && rect.top + rect.height / 2 < of.bottom);
  return { right: Math.max(...on.map((rect) => rect.right)), top: Math.min(...on.map((rect) => rect.top)), bottom: Math.max(...on.map((rect) => rect.bottom)) };
}

/** Whether an element holds blocks of its own, such as a card, rather than lines of text. */
function holdsBlocks(element: HTMLElement): boolean {
  return [...element.children].some((child) => {
    const { display } = getComputedStyle(child);
    return display !== 'none' && display !== 'contents' && !display.startsWith('inline');
  });
}

/** Whether something that stays put while the page scrolls, such as a header that sticks, lies over a point of an element. */
export function covered(element: Element, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) return false;
  const top = document.elementsFromPoint(x, y).find((one) => !inUi(one));
  if (!top || top.contains(element) || element.contains(top)) return false;
  for (let over: Element | null = top; over && !over.contains(element); over = over.parentElement) {
    const { position } = getComputedStyle(over);
    if (position === 'fixed' || position === 'sticky') return true;
  }
  return false;
}

/** The box around several boxes, or null when there are none. */
export function around(rects: DOMRect[]): DOMRect | null {
  if (!rects.length) return null;
  const left = Math.min(...rects.map((rect) => rect.left));
  const top = Math.min(...rects.map((rect) => rect.top));
  return new DOMRect(left, top, Math.max(...rects.map((rect) => rect.right)) - left, Math.max(...rects.map((rect) => rect.bottom)) - top);
}
