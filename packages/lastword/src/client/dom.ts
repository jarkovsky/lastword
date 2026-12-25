/** DOM helpers for the in-page editor. Nothing here touches the hub. */

/** Where in source an element was written, as `file:line:column`. The Vite plugin or the Next.js loader puts it there. */
export const STAMP_ATTR = 'data-lw';
/** Marks a copy of a block that the editor made. The page's framework does not know about it. */
export const CLONE_ATTR = 'data-lw-clone';
/** Hides the framework's own block while a copy stands in for it. */
export const HIDDEN_ATTR = 'data-lw-hidden';
/**
 * Marks an element that is not drawn for a moment, while a picture of it lies in its place. It keeps its room on
 * the page, and it stays visible as far as the browser is concerned: what is attached to a hidden element is hidden with it.
 */
export const VEILED_ATTR = 'data-lw-veiled';
/** Wraps data inside a copy so it cannot be typed into. */
export const LOCKED_ATTR = 'data-lw-locked';
/** Marks words in a copy that are hidden from the eye, so they cannot be typed into either (`unseen.ts`). */
export const UNSEEN_ATTR = 'data-lw-unseen';
/** The editor's own element. It stays last in its parent, so that what it draws can be attached to the page (`pins.ts`). */
export const HOST_TAG = 'last-word-root';
/** A piece of the editor's interface that is attached to an element of the page. It sits inside the host. */
export const PIN_TAG = 'last-word-pin';
/** Names an element of the page so that a pin can be attached to it. */
export const PIN_ATTR = 'data-lw-pin';
/** Set on the editor's element while "Hold to see original" is held: what it drew on the page steps back. */
export const PEEK_ATTR = 'data-lw-peek';
/** Marks a pin that stays in sight meanwhile: the card that is held, and the picture it shows. */
export const STAYS_ATTR = 'data-lw-stays';
/** Set on the editor's element while the page under it is dark: all it draws takes the dark tone (`tone.ts`). */
export const DARK_ATTR = 'data-lw-dark';
/** How data is marked in the markup handed to an agent. */
export const DATA_TAG = 'lw-data';
/** Set on the page's root element while a mode is on, to say which pointer the page shows. */
export const MODE_ATTR = 'data-lw-mode';
/** Marks the style sheet the editor adds to the page. */
export const STYLE_ATTR = 'data-lw-style';
/** Marks the element that shows a picture of how an element looked (`look.ts`). */
export const LOOK_ATTR = 'data-lw-look';

const SKIPPED_TAGS = new Set([
  'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION', 'IFRAME', 'CANVAS', 'VIDEO', 'AUDIO',
]);

/** Elements whose contents are not words of the page: code, form fields, media and drawings. */
export function isSkipped(element: Element): boolean {
  return SKIPPED_TAGS.has(element.tagName) || element.localName === 'svg';
}

/** A text with every run of white space, no-break spaces included, made one space, and none at either end. */
export function normalize(text: string): string {
  return text.replace(/[\s\u00a0]+/g, ' ').trim();
}

/** True for nodes that belong to the editor's own interface. */
export function inUi(node: Node | null): boolean {
  for (let current: Node | null = node; current; current = current instanceof ShadowRoot ? current.host : current.parentNode) {
    if (current instanceof Element && (current.localName === HOST_TAG || current.localName === PIN_TAG)) return true;
  }
  return false;
}

/** The editor-made copy a node sits in, if any. */
export function cloneOf(node: Node | null): HTMLElement | null {
  const element = node instanceof Element ? node : node?.parentElement;
  return element?.closest<HTMLElement>(`[${CLONE_ATTR}]`) ?? null;
}

/** Whether a change of the page is the page's own: not of the editor, its copies, or an attribute it sets. */
export function pagesOwn(record: MutationRecord): boolean {
  if (inUi(record.target) || cloneOf(record.target)) return false;
  if (record.type === 'attributes') return !record.attributeName?.startsWith('data-lw');
  // The editor's own element being put in place is not a change of the page.
  return !(record.type === 'childList' && [...record.addedNodes, ...record.removedNodes].every((node) => inUi(node)));
}

interface Fiber {
  return: Fiber | null;
  child: Fiber | null;
  sibling: Fiber | null;
  alternate: Fiber | null;
  stateNode: unknown;
  memoizedProps: Record<string, unknown> | null;
  _debugInfo?: { props?: Record<string, unknown> }[] | null;
}

/** What React keeps on a node under a key of its own, which starts with `prefix`. */
function reactKey<T>(node: object, prefix: string): T | null {
  for (const key of Object.keys(node)) {
    if (key.startsWith(prefix)) return (node as Record<string, T>)[key] ?? null;
  }
  return null;
}

function fiberOf(element: Element): Fiber | null {
  return reactKey<Fiber>(element, '__reactFiber$');
}

interface FiberRoot {
  current?: Fiber;
}

/**
 * The elements of one React root, each with the fiber that is on the page now, and the root and tree they were read
 * from. They stand until the end of the task they were read in, while the root still points to that tree
 * (`currentFiber`).
 */
let drawn: { root: FiberRoot; tree: Fiber; fibers: Map<Element, Fiber> } | null = null;

/**
 * The fiber of an element that holds what is on the page now. React keeps two fibers for each element
 * and renders into them by turns: one is on the page, the other holds the render before, and keeps it
 * until the next. An element points to the fiber it was made with, which may be either. The old one has
 * the old props, and leads up to the old render of each element around it: after a hot reload has moved
 * lines, the places in the code that were. The props React keeps on the element do not tell them apart,
 * since both fibers may hold the very same ones. Which is on the page is known from the root, which points
 * to its tree as it is now. From there up, each fiber leads to one with the props on the page: React points
 * a fiber up again whenever it renders into it, and renders into it whenever the props above it change.
 *
 * The tree is read once in a task and kept to the end of it, unless the root points to another tree before
 * then. React puts a render on the page between one task and the next, and changes nothing in the tree on the
 * page until it does: it renders into the other fibers. Looking that up needs no search for the root, which
 * would take longer than the lookup itself for each of the thousands of elements a page asks about in one go.
 * It is not kept for a later task: the root has two fibers too and points to them by turns, so two renders
 * later it points to the very fiber it did, while the elements a render left alone are on the fibers of the
 * render between.
 */
function currentFiber(element: Element): Fiber | null {
  const fiber = fiberOf(element);
  // A fiber that was never rendered into again has no other one.
  if (!fiber?.alternate) return fiber;
  if (drawn && drawn.root.current === drawn.tree) {
    const known = drawn.fibers.get(element);
    if (known) return known;
  }
  let container: Fiber | null = null;
  for (let node: Node | null = element; node && !container; node = node.parentNode) container = reactKey<Fiber>(node, '__reactContainer$');
  const root = container?.stateNode as FiberRoot | null | undefined;
  const current = root?.current;
  if (!root || !current) return fiber;
  if (drawn?.root !== root || drawn.tree !== current) {
    const fibers = new Map<Element, Fiber>();
    const stack = [current];
    for (let next = stack.pop(); next; next = stack.pop()) {
      if (next.stateNode instanceof Element) fibers.set(next.stateNode, next);
      for (let child = next.child; child; child = child.sibling) stack.push(child);
    }
    if (!drawn) queueMicrotask(() => (drawn = null));
    drawn = { root, tree: current, fibers };
  }
  return drawn.fibers.get(element) ?? fiber;
}

/** Whether React has taken charge of an element. Before that, changing its text breaks hydration. */
export function hasFiber(element: Element): boolean {
  return fiberOf(element) !== null;
}

/**
 * The stamps of everything that rendered an element, nearest first: the element
 * itself, then the components and elements around it. React knows the component
 * call sites; without React the DOM ancestors are the best available.
 */
export function chainOf(element: Element): string[] {
  const chain: string[] = [];
  const push = (value: unknown): void => {
    if (typeof value === 'string' && value && !chain.includes(value)) chain.push(value);
  };
  let fiber = currentFiber(element);
  if (fiber) {
    for (let depth = 0; fiber && depth < 80; depth++, fiber = fiber.return) {
      push(fiber.memoizedProps?.[STAMP_ATTR]);
      // Server components have no fiber of their own; React keeps their props here in dev.
      const info = fiber._debugInfo;
      if (Array.isArray(info)) {
        for (let i = info.length - 1; i >= 0; i--) push(info[i]?.props?.[STAMP_ATTR]);
      }
    }
  }
  if (!chain.length) {
    for (let current: Element | null = element; current; current = current.parentElement) {
      push(current.getAttribute(STAMP_ATTR));
    }
  }
  return chain;
}

export function sameChain(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/** The file part of a stamp such as `src/App.tsx:12:5`. */
export function stampFile(stamp: string): string {
  return stamp.replace(/:\d+:\d+$/, '');
}

/** Text nodes with visible words, in document order. */
export function textNodesIn(root: Node): Text[] {
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!parent || isSkipped(parent) || parent.closest('svg')) continue;
    if (normalize((node as Text).data)) nodes.push(node as Text);
  }
  return nodes;
}

/** The text nodes with visible words that are children of an element itself, not of an element inside it. */
export function directTextNodes(element: Element): Text[] {
  const nodes: Text[] = [];
  for (const child of element.childNodes) {
    if (child.nodeType === Node.TEXT_NODE && normalize((child as Text).data)) nodes.push(child as Text);
  }
  return nodes;
}

function isInline(element: Element): boolean {
  return getComputedStyle(element).display === 'inline';
}

/**
 * The element a person means when they click a text: its parent, or, when that
 * is a link or bold run inside a sentence, the element holding the whole sentence.
 */
export function blockFor(text: Text): HTMLElement | null {
  let element = text.parentElement;
  if (!element) return null;
  while (element.parentElement && isInline(element) && directTextNodes(element.parentElement).length > 0) {
    element = element.parentElement;
  }
  return element;
}

/** The text node at a point on screen, or null when the point is not on text. */
export function textAt(x: number, y: number): { node: Text; offset: number } | null {
  let node: Node | null = null;
  let offset = 0;
  const doc = document as Document & {
    caretPositionFromPoint?(x: number, y: number): { offsetNode: Node; offset: number } | null;
  };
  if (doc.caretPositionFromPoint) {
    const position = doc.caretPositionFromPoint(x, y);
    if (position) {
      node = position.offsetNode;
      offset = position.offset;
    }
  } else if (document.caretRangeFromPoint) {
    const range = document.caretRangeFromPoint(x, y);
    if (range) {
      node = range.startContainer;
      offset = range.startOffset;
    }
  }
  if (!node || node.nodeType !== Node.TEXT_NODE || !normalize((node as Text).data)) return null;
  if (inUi(node)) return null;

  // The caret snaps to the nearest text even from far away. Only accept a point inside the text's own boxes.
  const range = document.createRange();
  range.selectNodeContents(node);
  const inside = [...range.getClientRects()].some(
    (rect) => x >= rect.left - 2 && x <= rect.right + 2 && y >= rect.top - 2 && y <= rect.bottom + 2,
  );
  return inside ? { node: node as Text, offset } : null;
}

const HEADINGS = 'h1,h2,h3,h4,h5,h6';
/** What HTML counts as a section: the headings in one head what is in it, and nothing outside it. */
const SECTIONS = 'section,article,aside,nav';
/** A heading's rank: 1 for `h1`, which outranks every other. */
const levelOf = (heading: Element): number => Number(heading.localName[1]);
/**
 * The headings of the page inside an element, in order, but for those of a section inside it, which head that
 * section alone. No copy of the page's, and none of the editor's own.
 */
const headingsIn = (element: Element): Element[] =>
  [...element.querySelectorAll(HEADINGS)].filter((heading) => {
    const section = heading.parentElement?.closest(SECTIONS);
    return !cloneOf(heading) && !inUi(heading) && (!section || section === element || !element.contains(section));
  });

/** An element's own heading: the first heading in it, when it outranks every other in it. A list of cards with a title each has none. */
function ownHeading(element: Element): Element | null {
  const [first, ...rest] = headingsIn(element);
  return first && rest.every((other) => levelOf(other) > levelOf(first)) ? first : null;
}

/**
 * The heading near an element, which helps a reader place it. It is the element's own heading, such as a
 * section's; or else the nearest heading before it, within its section, that outranks every heading inside it: a
 * list of cards with an h3 each is placed by the h2 of its section, not by the h3 of a card before it. A heading in
 * another section heads that section alone, and a section whose own heading comes after the element still heads
 * it. `read` gives a heading's words.
 */
export function contextFor(element: Element, read: (heading: Element) => string): string {
  const words = (heading: Element): string => normalize(read(heading)).slice(0, 120);
  const own = ownHeading(element);
  if (own) return words(own);
  const inside = [...(element.matches(HEADINGS) ? [element] : []), ...headingsIn(element)];
  const limit = Math.min(7, ...inside.map(levelOf));
  const fits = (heading: Element | null): heading is Element => !!heading && levelOf(heading) < limit;
  for (let current: Element | null = element; current && current !== document.body; current = current.parentElement) {
    // Every heading before the element in this section was looked at: the section's own may come after it.
    if (current !== element && current.matches(SECTIONS)) {
      const heading = ownHeading(current);
      if (fits(heading)) return words(heading);
    }
    for (let sibling = current.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
      if (sibling.matches(SECTIONS)) continue;
      const candidates = headingsIn(sibling);
      if (sibling.matches(HEADINGS) && !cloneOf(sibling) && !inUi(sibling)) candidates.push(sibling);
      const heading = candidates.reverse().find(fits);
      if (heading) return words(heading);
    }
  }
  return '';
}

type RunItem = Text | HTMLElement;

export interface Layout {
  /** The block's elements in order, with `#` for each run of visible text. Words are left out. */
  shape: string;
  /** Each run of neighbouring text nodes. Locked data counts as part of the run it sits in. */
  runs: RunItem[][];
  /** Whether each run has any visible words. */
  visible: boolean[];
}

/** Reads the structure of a block: which elements it has and where its text runs are. */
export function layoutOf(root: Element): Layout {
  const runs: RunItem[][] = [];
  /** Markup as it comes, with the number of each run of text where it stands. */
  const tokens: (string | number)[] = [];
  let current: RunItem[] | null = null;
  const add = (item: RunItem): void => {
    if (!current) {
      current = [];
      tokens.push(runs.length);
      runs.push(current);
    }
    current.push(item);
  };
  const visit = (parent: Node): void => {
    for (const child of parent.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        add(child as Text);
      } else if (child instanceof HTMLElement && child.hasAttribute(LOCKED_ATTR)) {
        add(child);
      } else if (child instanceof Element) {
        // A copy the editor placed inside the framework's block is not part of the block.
        if (child.hasAttribute(CLONE_ATTR)) continue;
        current = null;
        if (isSkipped(child)) {
          tokens.push(`<${child.localName}/>`);
        } else {
          // A link's address is part of the structure: changing it is not a change of words.
          tokens.push(child.localName === 'a' ? `<a ${child.getAttribute('href') ?? ''}>` : `<${child.localName}>`);
          visit(child);
          tokens.push('</>');
        }
        current = null;
      }
    }
  };
  visit(root);
  const textOf = (run: RunItem[]): string =>
    run.map((item) => (item instanceof Text ? item.data : (item.textContent ?? ''))).join('');
  const visible = runs.map((run) => normalize(textOf(run)) !== '');
  const shape = tokens.map((token) => (typeof token === 'string' ? token : visible[token] ? '#' : '')).join('');
  return { shape, runs, visible };
}

/** A copy of a block for the person to type into, without anything the editor added to the original. */
export function copyOf(block: HTMLElement): HTMLElement {
  const copy = block.cloneNode(true) as HTMLElement;
  for (const nested of [...copy.querySelectorAll(`[${CLONE_ATTR}]`)]) nested.remove();
  for (const hidden of [...copy.querySelectorAll(`[${HIDDEN_ATTR}]`)]) hidden.removeAttribute(HIDDEN_ATTR);
  for (const element of [...copy.querySelectorAll('[id]')]) element.removeAttribute('id');
  for (const named of [...copy.querySelectorAll(`[${PIN_ATTR}]`)]) named.removeAttribute(PIN_ATTR);
  copy.removeAttribute('id');
  copy.removeAttribute(PIN_ATTR);
  copy.removeAttribute(HIDDEN_ATTR);
  copy.setAttribute(CLONE_ATTR, '');
  return copy;
}

function rename(element: Element, tag: string): void {
  const replacement = document.createElement(tag);
  for (const attribute of [...element.attributes]) replacement.setAttribute(attribute.name, attribute.value);
  replacement.append(...element.childNodes);
  element.replaceWith(replacement);
}

/** Turns the browser's bold and italic tags into the ones people write by hand. */
export function semanticize(root: Element): void {
  for (const bold of [...root.querySelectorAll('b')]) if (!bold.hasAttribute(STAMP_ATTR)) rename(bold, 'strong');
  for (const italic of [...root.querySelectorAll('i')]) if (!italic.hasAttribute(STAMP_ATTR)) rename(italic, 'em');
}

/**
 * Markup of a block with only what an agent needs to read it: tags, links,
 * source stamps, and `<lw-data>` around text that comes from data.
 */
export function cleanHtml(element: Element): string {
  const copy = element.cloneNode(true) as Element;
  for (const nested of [...copy.querySelectorAll(`[${CLONE_ATTR}]`)]) nested.remove();
  for (const locked of [...copy.querySelectorAll(`[${LOCKED_ATTR}]`)]) rename(locked, DATA_TAG);
  semanticize(copy);
  const keep = new Set(['href', STAMP_ATTR]);
  for (const node of [copy, ...copy.querySelectorAll('*')]) {
    for (const attribute of [...node.attributes]) {
      if (!keep.has(attribute.name)) node.removeAttribute(attribute.name);
    }
  }
  // Bare spans and font tags are left behind by the browser's own editing.
  for (const noise of [...copy.querySelectorAll('span, font')]) {
    if (!noise.attributes.length) noise.replaceWith(...noise.childNodes);
  }
  copy.normalize();
  return copy.outerHTML.replace(/\u00a0/g, ' ');
}

/** Markup with the source stamps and data marks taken out, for telling whether a block really changed. */
export function withoutStamps(html: string): string {
  return html.replace(new RegExp(` ${STAMP_ATTR}="[^"]*"`, 'g'), '').replace(new RegExp(`</?${DATA_TAG}>`, 'g'), '');
}

export function escapeAttribute(value: string): string {
  return value.replace(/["\\]/g, '\\$&');
}

/** Every element on the page that carries a given stamp, leaving out the editor's own copies. */
export function elementsWithStamp(stamp: string): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(`[${STAMP_ATTR}="${escapeAttribute(stamp)}"]`)].filter(
    (element) => !cloneOf(element),
  );
}

export function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  return [...bytes].map((byte) => byte.toString(36).padStart(2, '0')).join('').slice(0, 12);
}

/** How many characters into a block the caret sits, or null when it is somewhere else. */
export function caretOffsetIn(root: Element): number | null {
  const selection = document.getSelection();
  if (!selection || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer)) return null;
  const before = document.createRange();
  before.selectNodeContents(root);
  before.setEnd(range.startContainer, range.startOffset);
  return before.toString().length;
}

/** Puts the caret a number of characters into a block, never inside locked data or words hidden from the eye. */
export function placeCaret(root: Element, offset: number): void {
  const selection = document.getSelection();
  if (!selection) return;
  const range = document.createRange();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let remaining = offset;
  let last: Text | null = null;
  let placed = false;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    last = node;
    if (remaining <= node.data.length) {
      const lock = node.parentElement?.closest(`[${LOCKED_ATTR}], [${UNSEEN_ATTR}]`);
      if (lock && root.contains(lock)) range.setStartAfter(lock);
      else range.setStart(node, remaining);
      placed = true;
      break;
    }
    remaining -= node.data.length;
  }
  // Past the end: after the last text, or at the start of a block with none.
  if (!placed && last) range.setStart(last, last.data.length);
  else if (!placed) range.selectNodeContents(root);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

const BLOCK_TAGS = new Set(
  'ADDRESS ARTICLE ASIDE BLOCKQUOTE BR BUTTON DD DIV DL DT FIELDSET FIGCAPTION FIGURE FOOTER FORM H1 H2 H3 H4 H5 H6 HEADER HR LI MAIN NAV OL P PRE SECTION TABLE TBODY TD TFOOT TH THEAD TR UL'.split(' '),
);

/**
 * The words of a block, with a space wherever one block-level element ends and
 * the next begins, so a heading does not run into the paragraph after it.
 * `read` says what each text node holds; `skip` leaves elements out.
 */
export function wordsOf(
  root: Node,
  read: (node: Text) => string = (node) => node.data,
  skip?: (element: Element) => boolean,
): string {
  let text = '';
  const visit = (parent: Node): void => {
    for (const child of parent.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        text += read(child as Text);
      } else if (child instanceof Element) {
        if (isSkipped(child) || skip?.(child)) continue;
        const block = BLOCK_TAGS.has(child.tagName);
        if (block) text += ' ';
        visit(child);
        if (block) text += ' ';
      }
    }
  };
  visit(root);
  return text;
}

/** Where something sits on screen, hugging its words where it has any. */
export function rectOf(anchor: HTMLElement | Text): DOMRect | null {
  if (!anchor.isConnected) return null;
  const range = document.createRange();
  range.selectNodeContents(anchor);
  const rect = range.getBoundingClientRect();
  if (rect.width || rect.height) return rect;
  return anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : null;
}

/**
 * Keeps a choice in this browser, across reloads, or with `tab` for as long as the tab is open.
 * Storage can be blocked: the choice is then not remembered, and nothing else is lost.
 */
export function remember(key: string, value: string, tab = false): void {
  try {
    (tab ? sessionStorage : localStorage).setItem(key, value);
  } catch {
    // Not remembered across reloads.
  }
}

/** Whether an element fills its line, so that what is beside it is not the rest of its sentence. */
export function fillsLine(element: Element): boolean {
  return !getComputedStyle(element).display.startsWith('inline');
}
