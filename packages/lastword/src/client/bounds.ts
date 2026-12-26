/** How near the edges of the window what is drawn on the page may come. */
const EDGE = 4;

/** The window, without its scroll bar. */
export const windowBox = (): DOMRect => new DOMRect(0, 0, document.documentElement.clientWidth, window.innerHeight);

/** Whether two boxes have no part in common. */
export const apart = (one: DOMRect, other: DOMRect): boolean => one.right <= other.left || one.left >= other.right || one.bottom <= other.top || one.top >= other.bottom;

/** Whether any of a box is in the window. */
export const inWindow = (box: DOMRect): boolean => !apart(box, windowBox());

/** How far a box has to be moved to be whole in the window. Of one that is larger than the window, the start is kept in it. */
export function shiftInto(box: DOMRect, edge = EDGE): { x: number; y: number } {
  const { width, height } = windowBox();
  const move = (from: number, size: number, room: number): number => Math.max(edge, Math.min(from, room - size - edge)) - from;
  return { x: move(box.left, box.width, width), y: move(box.top, box.height, height) };
}

/** Whether a box is whole in the window. */
export function whole(box: DOMRect): boolean {
  const { x, y } = shiftInto(box);
  return !x && !y;
}
