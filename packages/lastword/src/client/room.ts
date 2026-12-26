import type { Session } from './session.js';

/** The room a text takes on the page whichever of several wordings it reads, held to an element that none of them moves. */
export interface Room {
  anchor: Element;
  /** The largest box, as an offset from the anchor's corner. */
  left: number;
  top: number;
  width: number;
  height: number;
  /** How wide the window was: a window of another width lays the text out anew. */
  windowWidth: number;
}

/**
 * Measures that room. A card kept clear of it, and held to its anchor, stays where it is while the person flips from one
 * wording to the next, however long each is. `box` gives what is measured, with the text reading one of them.
 */
export function measureRoom(session: Session, node: Text, wordings: string[], box: () => DOMRect | null): Room | null {
  const around: Element[] = [];
  for (let element = node.parentElement; element; element = element.parentElement) if (element.getClientRects().length) around.push(element);
  const taken = session.overlay.measure(node, wordings, () => ({ box: box(), corners: around.map((element) => element.getBoundingClientRect()) }));
  const boxes = taken.flatMap((one) => one.box ?? []);
  if (!boxes.length) return null;

  const stays = (_: Element, index: number): boolean =>
    taken.every(({ corners }) => Math.abs(corners[index].left - taken[0].corners[index].left) < 0.5 && Math.abs(corners[index].top - taken[0].corners[index].top) < 0.5);
  const at = around.findIndex(stays);
  const anchor = around[at] ?? document.body;
  const corner = at < 0 ? document.body.getBoundingClientRect() : taken[0].corners[at];

  const left = Math.min(...boxes.map((one) => one.left));
  const top = Math.min(...boxes.map((one) => one.top));
  const right = Math.max(...boxes.map((one) => one.right));
  const bottom = Math.max(...boxes.map((one) => one.bottom));
  return { anchor, left: left - corner.left, top: top - corner.top, width: right - left, height: bottom - top, windowWidth: window.innerWidth };
}

/** Where that room is in the window now. */
export function roomNow(room: Room): DOMRect {
  const corner = room.anchor.getBoundingClientRect();
  return new DOMRect(corner.left + room.left, corner.top + room.top, room.width, room.height);
}
