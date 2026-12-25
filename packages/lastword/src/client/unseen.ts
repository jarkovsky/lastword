import { LOCKED_ATTR, UNSEEN_ATTR, isSkipped, normalize } from './dom.js';

/**
 * Whether an element is hidden from the eye: not displayed, invisible, squeezed to a pixel, cut away, or moved off the page.
 * Not when it is faint or `opacity: 0`, which is how a page fades things in.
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
 * Keeps hidden words out of the way of typing: what takes no room is taken out, and what keeps its room cannot be typed
 * into. The copy has to be in the page, where it is styled.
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
 * Puts what was taken out of a copy back beside the neighbour that is still there, or at the end it was at. What was in an
 * element that the typing took out goes with it.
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
 * Types text in place of what is selected in a copy. The browser's command keeps the step on its list of what can be undone,
 * but it would take hidden words and data with the selection.
 */
export function typeInto(copy: HTMLElement, text: string): void {
  const range = selected(copy);
  if (range && reaches(copy, range)) typeOver(copy, range, text);
  else document.execCommand('insertText', false, text);
}

/**
 * Cuts the words that can be typed into out of what is selected. The browser cuts nothing from some selections that hold
 * hidden words, and takes data with the words beside it.
 */
export function cutFrom(copy: HTMLElement | null, event: ClipboardEvent): void {
  const range = copy && selected(copy);
  if (!copy || !range || range.collapsed || !reaches(copy, range) || !event.clipboardData) return;
  event.preventDefault();
  event.clipboardData.setData('text/plain', piecesOf(copy, range).map((piece) => piece.node.data.slice(piece.start, piece.end)).join(''));
  typeOver(copy, range, '');
}

/**
 * Takes out what is selected before a word is put together from several keys, as for Japanese: the browser lets nothing stop
 * that, and it takes hidden words and data with the selection.
 */
export function beforeComposing(copy: HTMLElement | null): void {
  const range = copy && selected(copy);
  if (copy && range && !range.collapsed && keptIn(copy).length) typeOver(copy, range, '');
}

/**
 * Selects all that is seen of a copy with hidden words: the browser selects nothing in one that begins or ends with them.
 * Returns false for a copy without any.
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
