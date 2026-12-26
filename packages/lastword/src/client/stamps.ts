import type { EditTarget } from '../shared/protocol.js';
import { STAMP_ATTR, cloneOf, inUi } from './dom.js';
import { chainOf } from './react.js';

/** Where an element was written (`parent`, when it carries a stamp of its own), and what rendered it. */
export function stampsOf(element: Element): Pick<EditTarget, 'parent' | 'callers'> {
  const chain = chainOf(element);
  const parent = element.getAttribute(STAMP_ATTR) ?? undefined;
  return { parent, callers: parent ? chain.slice(1) : chain };
}

/** Whether an element was rendered by exactly these places in the code, its own first. */
export function renderedBy(element: Element, chain: string[]): boolean {
  const own = chainOf(element);
  return own.length === chain.length && own.every((stamp, index) => stamp === chain[index]);
}

/** The place in the code that the element around a text carries. */
export const stampOver = (node: Text): string | undefined => node.parentElement?.getAttribute(STAMP_ATTR) ?? undefined;

/** The file part of a stamp such as `src/App.tsx:12:5`. */
const fileOf = (stamp: string): string => stamp.replace(/:\d+:\d+$/, '');

/** Every element of the page that carries a stamp, leaving out the editor's own copies. */
export const elementsWithStamp = (stamp: string): HTMLElement[] => pageElements(`[${STAMP_ATTR}="${CSS.escape(stamp)}"]`);

/** The elements of a kind that the file of a stamp put on the page, in the page's order. */
export const kindIn = (stamp: string, tag: string): HTMLElement[] => pageElements(`${CSS.escape(tag)}[${STAMP_ATTR}^="${CSS.escape(`${fileOf(stamp)}:`)}"]`);

/** Elements without a stamp of their own, which is what a Markdown file renders: those of a kind that the same places put on the page. */
export const unstamped = (tag: string, callers: string[]): HTMLElement[] =>
  pageElements(`${CSS.escape(tag)}:not([${STAMP_ATTR}])`).filter((element) => renderedBy(element, callers));

const pageElements = (selector: string): HTMLElement[] =>
  [...document.querySelectorAll<HTMLElement>(selector)].filter((element) => !cloneOf(element) && !inUi(element));
