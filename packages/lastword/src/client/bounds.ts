import { covered } from './marker-spot.js';

/** How near the edges of the window what is drawn on the page may come. */
const EDGE = 4;

/** The window, without its scroll bar. */
export const windowBox = (): DOMRect => new DOMRect(0, 0, document.documentElement.clientWidth, window.innerHeight);

/** Whether two boxes have no part in common. */
export const apart = (one: DOMRect, other: DOMRect): boolean => one.right <= other.left || one.left >= other.right || one.bottom <= other.top || one.top >= other.bottom;

/** The smallest box that holds two others. */
export function around(one: DOMRect, other: DOMRect): DOMRect {
  const [left, top] = [Math.min(one.left, other.left), Math.min(one.top, other.top)];
  return new DOMRect(left, top, Math.max(one.right, other.right) - left, Math.max(one.bottom, other.bottom) - top);
}

/** Whether any of a box is in the window. */
export const inWindow = (box: DOMRect): boolean => !apart(box, windowBox());

/** How far a box has to be moved to be whole in the window. Of one that is larger than the window, the start is kept in it. */
export function shiftInto(box: DOMRect, edge = EDGE): { x: number; y: number } {
  const { width, height } = windowBox();
  const move = (from: number, size: number, room: number): number => Math.max(edge, Math.min(from, room - size - edge)) - from;
  return { x: move(box.left, box.width, width), y: move(box.top, box.height, height) };
}

/** Whether a box is whole in the window. */
export function whole(box: DOMRect, edge = EDGE): boolean {
  const { x, y } = shiftInto(box, edge);
  return !x && !y;
}

/**
 * Scrolls to an element, unless all of it is in sight already. `over` is the agent's card, which lies over the page: the
 * element comes to the middle of the room above it, which leaves room for a card under the element too.
 */
export function bringInSight(element: Element, over: DOMRect | null): void {
  const box = element.getBoundingClientRect();
  if (whole(box, 0) && !(over && !apart(box, over)) && !covered(element, box.left + box.width / 2, box.top + 1)) return;
  const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  const { height } = windowBox();
  const free = over && box.left < over.right && box.right > over.left ? over.top : height;
  // Not much higher than the middle of the window: a header that sticks may lie over its top.
  const middle = Math.max(height / 3, Math.min(free, height) / 2);
  if (scrollsInside(element) || box.height > free) element.scrollIntoView({ block: 'center', behavior });
  else window.scrollBy({ top: box.top + box.height / 2 - middle, behavior });
}

/** Whether something other than the page itself is to be scrolled to an element. */
function scrollsInside(element: Element): boolean {
  for (let around = element.parentElement; around && around !== document.body && around !== document.documentElement; around = around.parentElement) {
    if (around.scrollHeight > around.clientHeight && /auto|scroll/.test(getComputedStyle(around).overflowY)) return true;
  }
  return false;
}
