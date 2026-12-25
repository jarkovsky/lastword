import { inUi } from './dom.js';

/** A marker's height, and its width with one glyph (`.marker` in `styles.ts`). */
export const MARKER_SIZE = 22;
/** How wide a marker is with the spinner or the tick beside its glyph. */
const WIDE_MARKER = 38;
/** How far a marker keeps from the words before it and from the edges of the window. */
const GAP = 4;

interface Point {
  left: number;
  top: number;
}

/**
 * Where a marker `wide` pixels wide goes, so that it hides none of the words it marks (`nodes`, in `element`): past the
 * end of their last line, or over the end of the first one where there is no room; on the top edge of a box of blocks.
 * It follows from the layout alone, never from where the pointer is.
 */
export function markerSpot(element: Element, nodes: Node[], wide: number): Point | null {
  const width = window.innerWidth;
  const held = (left: number, top: number): Point => ({ left: Math.round(Math.max(GAP, Math.min(left, width - wide - GAP))), top: Math.round(top) });
  const block = element.isConnected ? element.getBoundingClientRect() : null;
  const onEdge = block?.width ? held(block.right - wide - 10, block.top - MARKER_SIZE / 2) : null;
  if (onEdge && nodes.some((node) => node instanceof HTMLElement && holdsBlocks(node))) return onEdge;
  const range = document.createRange();
  const rects = nodes.flatMap((node) => {
    if (!node.isConnected) return [];
    range.selectNodeContents(node);
    return [...range.getClientRects()].filter((rect) => rect.width && rect.height);
  });
  // Nothing of it is drawn as text, such as an image: it is marked like a box.
  if (!rects.length) return onEdge;

  const last = lineOf(rects, rects.reduce((low, rect) => (rect.bottom > low.bottom + 0.5 ? rect : low)));
  // Beside its block there is room up to the edge of the block it is in: a card's padding, or a column's margin.
  const around = block && element.parentElement?.getBoundingClientRect();
  const room = Math.min(width - GAP, Math.max(block?.right ?? 0, around?.right ?? 0) || width);
  // Room is kept for the spinner or the tick beside its glyph, so that it stays put when it widens.
  if (last.right + GAP + Math.max(wide, WIDE_MARKER) <= room) return held(last.right + GAP, (last.top + last.bottom) / 2 - MARKER_SIZE / 2);
  const first = lineOf(rects, rects.reduce((upper, rect) => (rect.top < upper.top - 0.5 ? rect : upper)));
  return held(first.right - wide, first.top - MARKER_SIZE - 2);
}

/** The line that a box of text is on: the boxes whose middle lies within its height. */
function lineOf(rects: DOMRect[], of: DOMRect): { right: number; top: number; bottom: number } {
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
