import { CLONE_ATTR, STAMP_ATTR, blockFor, cloneOf, directTextNodes, inUi, textAt, textNodesIn } from './dom.js';

/**
 * What the person points at on the page: the text under the pointer and the block it is in, or else the nearest
 * element with a place in the code, and what a person would call it. It reads the page alone, nothing of what the
 * editor holds, so it stands apart from the editor that follows the pointer.
 */

export interface Target {
  block: HTMLElement;
  /** The framework's text node the person pointed at, when there is one. */
  node: Text | null;
}

/** What a person would call an element of each kind. */
const NAMES: Record<string, string> = {
  p: 'this paragraph',
  a: 'this link',
  button: 'this button',
  li: 'this list item',
  ul: 'this list',
  ol: 'this list',
  img: 'this image',
  table: 'this table',
  td: 'this cell',
  th: 'this cell',
  input: 'this field',
  textarea: 'this field',
  select: 'this field',
  label: 'this label',
  blockquote: 'this quote',
  nav: 'this navigation',
  form: 'this form',
  header: 'this header',
  footer: 'this footer',
  section: 'this section',
  article: 'this section',
  main: 'this page’s content',
};

/** What a person would call an element, for the label that says what a note will be pinned to. */
export function nameOf(element: Element): string {
  const tag = element.localName;
  if (/^h[1-6]$/.test(tag)) return 'this heading';
  return NAMES[tag] ?? 'this part';
}

/** What the pointer is over at a point: a text and the block it is in, or else the nearest element with a place in the code. */
export function targetAt(x: number, y: number): Target | null {
  const hit = textAt(x, y);
  if (hit) {
    const clone = cloneOf(hit.node);
    const block = clone ?? blockFor(hit.node);
    if (block && block !== document.body) return { block, node: clone ? null : hit.node };
  }
  const element = document.elementFromPoint(x, y);
  if (!element || inUi(element)) return null;
  const clone = cloneOf(element);
  if (clone) return { block: clone, node: null };
  // The padding of a button or heading still means its text: its own, or else the only text in it.
  let node: Text | undefined = directTextNodes(element)[0];
  if (!node) {
    const texts = textNodesIn(element).filter((text) => !cloneOf(text));
    if (texts.length === 1) node = texts[0];
  }
  if (node) {
    const block = blockFor(node);
    if (block && block !== document.body) return { block, node };
  }
  const block = element.closest<HTMLElement>(`[${STAMP_ATTR}]`);
  if (!block || block === document.body || block === document.documentElement) return null;
  return { block, node: null };
}

/** Whether a target is a text that can be retyped, or the copy it is retyped in. */
export function isText(target: Target): boolean {
  return !!target.node || target.block.hasAttribute(CLONE_ATTR);
}
