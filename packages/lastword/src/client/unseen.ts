/**
 * Words that are in the page but hidden from the eye, such as a label that only a screen reader reads, and
 * what else in a text cannot be typed into: data, such as the name in "Welcome back, Sam".
 *
 * A person cannot mean to change words they cannot see. In the copy they type into, such words are kept
 * as they are and where they are, whatever is selected around them, and the words that are seen are typed
 * over as in any other text. Data is kept the same way: it is not written in the code, so it cannot be
 * retyped, and it is never shown selected. Chrome takes it with the words beside it when those are typed
 * over or deleted, even when the selection it shows stops short of it.
 *
 * Hidden words that take no room on the page, as a screen-reader-only label does, are taken out of the copy
 * while it is typed into and put back in their place when it is done: the browser then edits what is seen
 * exactly as it edits any other text, with nothing it cannot type into beside it. Hidden words that keep
 * their room stay where they are and cannot be typed into, and a change that would reach them is made by
 * hand to the words that are seen only. Browsers handle a part that cannot be typed into poorly at the
 * edges of a text, so that way is kept for what cannot be taken out.
 */

import { LOCKED_ATTR, UNSEEN_ATTR, isSkipped, normalize } from './dom.js';

/**
 * Whether an element of the page is hidden from the eye. This is the one place that decides it.
 *
 * Hidden: not displayed (`display: none`); invisible (`visibility: hidden` or `collapse`), unless a part of it is
 * made visible again; squeezed to a pixel or less with what does not fit cut off, which is how the usual
 * screen-reader-only class hides a label; cut away by a clip (`clip: rect(0 0 0 0)`, `clip-path: inset(50%)`);
 * or moved above or left of the page, where nothing can be scrolled to (`left: -9999px`).
 *
 * Not hidden: words in a faint colour or small type, which can still be read, and `aria-hidden`, which hides
 * words from a screen reader, not from the eye. Nor `opacity: 0`: it is how a page fades something in and
 * out, so it does not say that the words are never meant to be seen.
 */
export function hiddenFromEye(element: Element): boolean {
  const style = getComputedStyle(element);
  if (style.display === 'none') return true;
  if (style.visibility !== 'visible') return ![...element.querySelectorAll('*')].some((inner) => getComputedStyle(inner).visibility === 'visible');
  const box = element.getBoundingClientRect();
  if ((box.width <= 1 && style.overflowX !== 'visible') || (box.height <= 1 && style.overflowY !== 'visible')) return true;
  if (clippedAway(style, box)) return true;
  return box.right + window.scrollX <= 0 || box.bottom + window.scrollY <= 0;
}

/** Whether a clip leaves nothing of an element to see. */
function clippedAway(style: CSSStyleDeclaration, box: DOMRect): boolean {
  // `clip` applies only to an element taken out of the flow. An edge given as `auto` is not clipped.
  const rect = /^rect\((.*)\)$/.exec(style.clip);
  if (rect && (style.position === 'absolute' || style.position === 'fixed')) {
    const [top, right, bottom, left] = rect[1].split(/[\s,]+/).map((value) => (value === 'auto' ? NaN : parseFloat(value)));
    if (right - left <= 1 || bottom - top <= 1) return true;
  }
  const inset = /^inset\(([^)]*)\)/.exec(style.clipPath);
  if (inset) {
    const values = inset[1].split(/\s+round\s+/)[0].trim().split(/\s+/);
    const [top = '0', right = top, bottom = top, left = right] = values;
    const length = (value: string, of: number): number => (value.endsWith('%') ? (parseFloat(value) / 100) * of : parseFloat(value) || 0);
    if (length(top, box.height) + length(bottom, box.height) >= box.height - 1) return true;
    if (length(left, box.width) + length(right, box.width) >= box.width - 1) return true;
  }
  return false;
}

/** Hidden words that were taken out of a copy while it is typed into, and where they go back. */
export interface SetAside {
  element: Element;
  parent: Node;
  before: Node | null;
  after: Node | null;
}

/**
 * Keeps what is hidden from the eye in a copy out of the way of typing: takes out what takes no room, and marks
 * what keeps its room as a part that cannot be typed into. The copy has to be in the page, where it is styled as its
 * original is. Only elements that hold words are touched. Returns what was taken out, for `putBack`.
 */
export function setUnseenAside(copy: HTMLElement): SetAside[] {
  const aside: SetAside[] = [];
  const visit = (parent: Element): void => {
    for (const child of parent.children) {
      if (isSkipped(child) || !normalize(child.textContent ?? '')) continue;
      if (!hiddenFromEye(child)) {
        visit(child);
        continue;
      }
      // Marked either way, so that what the copy holds can be told from what is seen once it is put back.
      child.setAttribute(UNSEEN_ATTR, '');
      if (takesNoRoom(child)) {
        aside.push({ element: child, parent, before: child.previousSibling, after: child.nextSibling });
      } else {
        // Not a place for the caret: the browser steps over it, and types nothing into it.
        child.setAttribute('contenteditable', 'false');
      }
    }
  };
  visit(copy);
  for (const { element } of aside) element.remove();
  return aside;
}

/** Whether an element is out of the flow of the page, so that taking it out moves nothing. */
function takesNoRoom(element: Element): boolean {
  const { display, position } = getComputedStyle(element);
  return display === 'none' || position === 'absolute' || position === 'fixed';
}

/**
 * Puts what was taken out of a copy back where it was: after the node that was before it, or before the node that
 * was after it, whichever is still there. One that has lost both goes back at the start if it was first, and at the
 * end otherwise. One whose element was taken out by the typing goes with it.
 */
export function putBack(aside: SetAside[]): void {
  for (const { element, parent, before, after } of aside) {
    if (before?.parentNode === parent) parent.insertBefore(element, before.nextSibling);
    else if (after?.parentNode === parent) parent.insertBefore(element, after);
    else if (!before) parent.insertBefore(element, parent.firstChild);
    else parent.appendChild(element);
  }
  aside.length = 0;
}

/** What in a copy cannot be typed into: hidden words that keep their room, and data. */
const keptIn = (copy: HTMLElement): Element[] => [...copy.querySelectorAll(`[${UNSEEN_ATTR}], [${LOCKED_ATTR}]`)];

/** Whether a change of a range would reach what cannot be typed into: it holds some of it, or it is a caret in it. */
function reaches(copy: HTMLElement, range: Range): boolean {
  return keptIn(copy).some((kept) => (range.collapsed ? kept.contains(range.startContainer) : range.intersectsNode(kept)));
}

/** The part of the copy that keeps a text from being typed into, if any: words hidden from the eye, or data. */
function keptBy(copy: HTMLElement, node: Text): Element | null {
  const kept = node.parentElement?.closest('[contenteditable="false"]');
  return kept && copy.contains(kept) ? kept : null;
}

/** A stretch of one text that can be typed into. */
interface Piece {
  node: Text;
  start: number;
  end: number;
}

/** What a range holds of the texts that can be typed into, in order. */
function piecesOf(copy: HTMLElement, range: Range): Piece[] {
  const pieces: Piece[] = [];
  const walker = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (!range.intersectsNode(node) || keptBy(copy, node)) continue;
    const start = node === range.startContainer ? range.startOffset : 0;
    const end = node === range.endContainer ? range.endOffset : node.length;
    pieces.push({ node, start, end: Math.max(start, end) });
  }
  return pieces;
}

/**
 * Replaces what a range holds of the words that can be typed into with `text`, and leaves the caret after it.
 * What else the range holds stays where it is. Text that has nowhere else to go is put right after what cannot be typed into.
 */
function typeOver(copy: HTMLElement, range: Range, text: string): void {
  const [first, ...rest] = piecesOf(copy, range);
  const selection = document.getSelection();
  if (!selection) return;
  if (first) {
    for (const piece of rest.reverse()) piece.node.deleteData(piece.start, piece.end - piece.start);
    // The first is typed over by the browser's own command, which leaves the caret where the browser can type
    // even when no seen words are left, and which can be undone.
    selection.setBaseAndExtent(first.node, first.start, first.node, first.end);
    if (text) document.execCommand('insertText', false, text);
    else if (first.end > first.start) document.execCommand('delete');
    return;
  }
  if (!text) return;
  const kept = keptIn(copy).find((element) => element.contains(range.startContainer) || range.intersectsNode(element));
  if (!kept) return;
  const next = kept.nextSibling;
  const node = next instanceof Text ? next : kept.parentNode?.insertBefore(document.createTextNode(''), next);
  if (!node) return;
  node.insertData(0, text);
  selection.collapse(node, text.length);
}

function selected(copy: HTMLElement): Range | null {
  const selection = document.getSelection();
  if (!selection?.rangeCount) return null;
  const range = selection.getRangeAt(0);
  return copy.contains(range.commonAncestorContainer) ? range.cloneRange() : null;
}

/**
 * Keeps a change the browser is about to make in a copy from reaching words that are hidden from the eye, or data.
 * Called with every `beforeinput` of the copy. A change that would reach them is made here instead.
 */
export function keepUnseen(copy: HTMLElement | null, event: InputEvent): void {
  if (!copy) return;
  const kind = event.inputType;
  if (!kind.startsWith('insert') && !kind.startsWith('delete')) return;
  let range = selected(copy);
  // A key that takes away from a caret takes what the browser says it would: the letter or the word before it.
  const target = event.getTargetRanges()[0];
  if ((!range || range.collapsed) && kind.startsWith('delete') && target) {
    range = document.createRange();
    range.setStart(target.startContainer, target.startOffset);
    range.setEnd(target.endContainer, target.endOffset);
  }
  if (!range || !reaches(copy, range) || !event.cancelable) return;
  event.preventDefault();
  const text = kind.startsWith('insert') ? (event.data ?? event.dataTransfer?.getData('text/plain') ?? '') : '';
  typeOver(copy, range, oneLine(text));
}

/** Words brought in from elsewhere, as one line: a text that is retyped is typed without breaks. */
export function oneLine(text: string): string {
  return text.replace(/\s*\n\s*/g, ' ');
}

/**
 * Types text in place of what is selected in a copy, as a key would. The browser's own command is used where it
 * can be, which keeps the step on its list of what can be undone; it does not ask the page first, so a selection
 * that holds hidden words or data is typed over here.
 */
export function typeInto(copy: HTMLElement, text: string): void {
  const range = selected(copy);
  if (range && reaches(copy, range)) typeOver(copy, range, text);
  else document.execCommand('insertText', false, text);
}

/**
 * Cuts what is selected in a copy. The browser cuts nothing at all from some selections that hold hidden words, and
 * cuts data with the words beside it, so such a selection is cut here: the words that can be typed into go to the
 * clipboard and out of the copy, the hidden words and the data stay.
 */
export function cutFrom(copy: HTMLElement | null, event: ClipboardEvent): void {
  const range = copy && selected(copy);
  if (!copy || !range || range.collapsed || !reaches(copy, range) || !event.clipboardData) return;
  event.preventDefault();
  event.clipboardData.setData('text/plain', piecesOf(copy, range).map((piece) => piece.node.data.slice(piece.start, piece.end)).join(''));
  typeOver(copy, range, '');
}

/**
 * Makes way for a word that is put together from several keys, as for Japanese or Chinese. The browser does not let
 * the page stop that, takes hidden words and data with a selection that holds them, and puts nothing in place of a
 * selection beside them. So in a copy with either, what is selected is taken out before the word is begun at the caret.
 */
export function beforeComposing(copy: HTMLElement | null): void {
  const range = copy && selected(copy);
  if (copy && range && !range.collapsed && keptIn(copy).length) typeOver(copy, range, '');
}

/**
 * Selects all that is seen of a copy that holds hidden words, from its first seen word to its last. The browser's own
 * command selects nothing in a copy that begins or ends with words it cannot type into, and a selection that takes
 * them in at either end cannot be deleted. Returns false for a copy without hidden words, which the browser selects.
 */
export function selectAllOf(copy: HTMLElement): boolean {
  if (!copy.querySelector(`[${UNSEEN_ATTR}]`)) return false;
  const seen: Text[] = [];
  const walker = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (normalize(node.data) && !node.parentElement?.closest(`[${UNSEEN_ATTR}]`)) seen.push(node);
  }
  const first = seen[0];
  const last = seen[seen.length - 1];
  const selection = document.getSelection();
  if (!first || !last || !selection) return true;
  const range = document.createRange();
  // Data at either end is taken in whole.
  const lockedFirst = keptBy(copy, first);
  const lockedLast = keptBy(copy, last);
  if (lockedFirst) range.setStartBefore(lockedFirst);
  else range.setStart(first, 0);
  if (lockedLast) range.setEndAfter(lockedLast);
  else range.setEnd(last, last.length);
  selection.removeAllRanges();
  selection.addRange(range);
  return true;
}
