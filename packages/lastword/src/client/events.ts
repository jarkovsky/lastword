/**
 * What the editor does with the page's own pointer events while it is switched
 * on. The page hears none of them. Whether the browser's default is cancelled
 * too is decided here, apart from the DOM, so that it can be tested.
 */

/**
 * A browser that sees one of these cancelled does not send the mouse events
 * that follow it. The editor starts an edit from `mousedown`, so they are
 * never cancelled.
 */
const BEFORE_MOUSE = new Set(['pointerdown', 'pointerup', 'touchstart', 'touchend']);

/** Left to the browser in the text being typed: the caret, a selection, the context menu. */
const NEEDED_TO_TYPE = new Set(['mouseup', 'dblclick', 'contextmenu']);

/** Whether the default of a page event is cancelled; `typing` says it happened in the text being edited. */
export function cancelsDefault(type: string, typing: boolean): boolean {
  if (BEFORE_MOUSE.has(type)) return false;
  return !(typing && NEEDED_TO_TYPE.has(type));
}

/**
 * What tells a page where the pointer is. The page hears none of it while the
 * editor is on; styles that depend on `:hover` are the browser's and still apply.
 */
export const HOVER_EVENTS = [
  'pointermove',
  'pointerover',
  'pointerout',
  'pointerenter',
  'pointerleave',
  'mousemove',
  'mouseover',
  'mouseout',
  'mouseenter',
  'mouseleave',
] as const;
