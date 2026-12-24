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

/**
 * Cancelled wherever it happens, in the text being typed as well. A drop would put what was dragged
 * into the page, styling and all, or open a dropped file in place of the page. Words come into the
 * text being typed only typed or pasted, and a paste brings the words without their styling.
 */
const BRINGS_IN = new Set(['drop']);

/**
 * Whether the default of a page event is cancelled; `typing` says it happened in the text being edited.
 * The rest of what the editor stops is cancelled too: a click would follow a link or press a button,
 * and a drag would start.
 */
export function cancelsDefault(type: string, typing: boolean): boolean {
  if (BEFORE_MOUSE.has(type)) return false;
  if (BRINGS_IN.has(type)) return true;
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
