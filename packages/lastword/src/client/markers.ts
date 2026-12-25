import type { Edit, VariationRequest } from '../shared/protocol.js';
import { inUi, rectOf } from './dom.js';
import type { Pin } from './pins.js';

/**
 * The markers on the page, one on each element that has something unfinished, and where each goes: past the end of
 * the words it marks, or above them, or on the top edge of something that holds blocks of its own, so that it hides
 * none of them. It reads the layout of the page and nothing the editor holds, so it stands apart from the editor,
 * which draws the markers (`renderMarkers`) and places them on every frame.
 */

/** One marker on the page: everything changed or noted on one element. */
export interface Marker {
  key: Element;
  pin: Pin;
  button: HTMLButtonElement;
  nodes: (HTMLElement | Text)[];
  /** Whether what it marks holds blocks of its own, such as a card, rather than lines of text. */
  boxed: boolean;
  ids: string[];
  /** Other wordings that wait to be picked from, each with the text it is for. */
  wordings: Wording[];
  sig: string;
  /** How wide its button is, 0 until it is measured: once it is shown, and again whenever what it holds changes. */
  wide: number;
}

export interface Wording {
  request: VariationRequest;
  node: Text;
}

/** How long a change that has landed says so on the page before its marker goes, or is only a dot. */
export const LANDED_MARK_MS = 2600;

/**
 * Whether the page still reads the way an edit that landed made it: the edit itself put nothing back, and nothing put it
 * back since. The text it changed keeps its mark for as long.
 */
export const stillChanged = (edit: Edit, all: Edit[]): boolean =>
  edit.kind !== 'note' && !edit.reverts && !all.some((other) => other.reverts === edit.id && other.status === 'landed');

/** The state that says most about a group of edits: what went wrong first, then what is on its way. */
export function toneOf(edits: Edit[]): Edit['status'] {
  const has = (...statuses: Edit['status'][]): boolean => edits.some((edit) => statuses.includes(edit.status));
  if (has('failed', 'mismatch')) return 'failed';
  if (has('working', 'applied')) return 'working';
  if (has('sent')) return 'sent';
  if (has('pending')) return 'pending';
  return 'landed';
}

/**
 * Whether something that stays put while the page scrolls, such as a header
 * that sticks or a dialog's backdrop, lies over a point of an element.
 */
export function covered(anchor: Element, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) return false;
  const top = document.elementsFromPoint(x, y).find((element) => !inUi(element));
  if (!top || top === anchor || top.contains(anchor) || anchor.contains(top)) return false;
  for (let element: Element | null = top; element && !element.contains(anchor); element = element.parentElement) {
    const position = getComputedStyle(element).position;
    if (position === 'fixed' || position === 'sticky') return true;
  }
  return false;
}

/** The part of the screen a marker's edits take up, with the marker itself when it is shown: what the card it opens keeps clear of. */
export function markedRect(marker: Marker): DOMRect | null {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  const take = (rect: DOMRect): void => {
    left = Math.min(left, rect.left);
    top = Math.min(top, rect.top);
    right = Math.max(right, rect.right);
    bottom = Math.max(bottom, rect.bottom);
  };
  for (const node of marker.nodes) {
    const rect = rectOf(node);
    if (rect && (rect.width || rect.height)) take(rect);
  }
  if (left === Infinity) return null;
  if (marker.pin.shown) {
    const own = marker.button.getBoundingClientRect();
    if (own.width) take(own);
  }
  return new DOMRect(left, top, right - left, bottom - top);
}

/** A marker's height, and its width with one glyph (`.marker` in `styles.ts`). */
export const MARKER_SIZE = 22;
/** How wide a marker is with the spinner or the tick beside its glyph. */
const WIDE_MARKER = 38;

/** Whether an element holds blocks of its own, such as a card, rather than lines of text. */
export function holdsBlocks(element: HTMLElement): boolean {
  for (const child of element.children) {
    const display = getComputedStyle(child).display;
    if (display !== 'none' && display !== 'contents' && !display.startsWith('inline')) return true;
  }
  return false;
}

/**
 * Where a marker `wide` pixels wide goes, so that it hides none of the words it marks: past the end of their
 * last line, a little apart, where their block or the one it is in leaves room for it; else over the end of
 * their first line, above them.
 * On something that holds blocks of its own, such as a card, it sits on the top edge near the right corner,
 * over the padding. It stays inside the window from side to side. The place follows from the layout alone,
 * never from where the pointer is; the pin holds it to the element while the page scrolls.
 */
export function markerSpot(marker: Marker, wide: number): { left: number; top: number } | null {
  const width = window.innerWidth;
  const held = (left: number, top: number): { left: number; top: number } => ({
    left: Math.round(Math.max(4, Math.min(left, width - wide - 4))),
    top: Math.round(top),
  });
  const block = marker.key.isConnected ? marker.key.getBoundingClientRect() : null;
  const onEdge = block?.width ? held(block.right - wide - 10, block.top - MARKER_SIZE / 2) : null;
  if (marker.boxed && onEdge) return onEdge;
  const rects: DOMRect[] = [];
  const range = document.createRange();
  for (const node of marker.nodes) {
    if (!node.isConnected) continue;
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) if (rect.width && rect.height) rects.push(rect);
  }
  // Nothing of it is drawn as text, such as an image: it is marked like a box.
  if (!rects.length) return onEdge;
  /** The line a box of text is on: those whose middle lies within its height. */
  const line = (of: DOMRect): { end: number; top: number; bottom: number } => {
    const on = rects.filter((rect) => rect.top + rect.height / 2 > of.top && rect.top + rect.height / 2 < of.bottom);
    return { end: Math.max(...on.map((rect) => rect.right)), top: Math.min(...on.map((rect) => rect.top)), bottom: Math.max(...on.map((rect) => rect.bottom)) };
  };
  const last = line(rects.reduce((low, rect) => (rect.bottom > low.bottom + 0.5 ? rect : low)));
  // Beside its block there is room up to the edge of the block it is in: a card's padding, or a column's margin.
  const around = block && marker.key.parentElement?.getBoundingClientRect();
  const room = Math.min(width - 4, Math.max(block?.right ?? 0, around?.right ?? 0) || width);
  const gap = 4;
  // Room is kept for a marker with the spinner or the tick beside its glyph, so that it stays put when it widens.
  if (last.end + gap + Math.max(wide, WIDE_MARKER) <= room) return held(last.end + gap, (last.top + last.bottom) / 2 - MARKER_SIZE / 2);
  const first = line(rects.reduce((upper, rect) => (rect.top < upper.top - 0.5 ? rect : upper)));
  return held(first.end - wide, first.top - MARKER_SIZE - 2);
}
