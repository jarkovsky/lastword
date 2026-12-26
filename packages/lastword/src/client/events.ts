/** A browser that sees one of these cancelled sends no mouse events after it, and `mousedown` is what starts an edit. */
const BEFORE_MOUSE = new Set(['pointerdown', 'pointerup', 'touchstart', 'touchend']);

/** Left to the browser in the text being typed: the caret, a selection, the context menu. */
const NEEDED_TO_TYPE = new Set(['mouseup', 'dblclick', 'contextmenu']);

/** Cancelled in the text being typed as well: a drop would bring its styling along, or open a file in place of the page. */
const BRINGS_IN = new Set(['drop']);

/**
 * Whether the default of a page event is cancelled while the editor is on. `typing` says it happened in the text being
 * edited.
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
