import type { Look } from '../shared/protocol.js';
import { CounterBook, unescaped } from './counters.js';
import { CLONE_ATTR, HOST_TAG, LOOK_ATTR, inUi } from './dom.js';

/**
 * A picture of an element: a copy of it that looks the same with nothing of
 * the page around it. A note asks the agent for a change the editor cannot
 * show beforehand, so what the element looked like is taken when the note is
 * sent. Shown again over the element, it is the "before" to compare with.
 *
 * The copy carries every style on its own elements. The page's style sheets
 * may be the very thing the agent changes, and a copy that leant on them would
 * change along. What an element takes from the browser's own defaults is left
 * out: that is most of it, and it is what keeps a picture small.
 */

const SVG = 'http://www.w3.org/2000/svg';
/** An element with more inside it than this is not pictured: taking it would hold the page up. */
const MAX_ELEMENTS = 1000;
/** What a picture may weigh. The hub takes it in one request. */
const MAX_HTML = 1_400_000;

/** What a child takes from its parent when nothing sets it. */
const INHERITED = new Set([
  'border-collapse', 'border-spacing', 'caption-side', 'caret-color', 'color', 'color-scheme', 'cursor', 'direction',
  'empty-cells', 'fill', 'fill-opacity', 'fill-rule', 'font-family', 'font-feature-settings', 'font-kerning',
  'font-optical-sizing', 'font-size', 'font-size-adjust', 'font-stretch', 'font-style', 'font-synthesis-weight',
  'font-synthesis-style', 'font-synthesis-small-caps', 'font-variant-alternates', 'font-variant-caps',
  'font-variant-east-asian', 'font-variant-ligatures', 'font-variant-numeric', 'font-variant-position',
  'font-variation-settings', 'font-weight', 'hyphens', 'image-rendering', 'letter-spacing', 'line-break', 'line-height',
  'list-style-image', 'list-style-position', 'list-style-type', 'marker-end', 'marker-mid', 'marker-start', 'orphans',
  'overflow-wrap', 'paint-order', 'pointer-events', 'quotes', 'shape-rendering', 'stroke', 'stroke-dasharray',
  'stroke-dashoffset', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-opacity', 'stroke-width',
  'tab-size', 'text-align', 'text-align-last', 'text-anchor', 'text-indent', 'text-rendering', 'text-shadow',
  'text-size-adjust', 'text-transform', 'text-underline-offset', 'text-underline-position', 'text-wrap-mode',
  'text-wrap-style', 'visibility', 'white-space-collapse', 'widows', 'word-break', 'word-spacing', 'writing-mode',
  '-webkit-font-smoothing', '-webkit-text-fill-color', '-webkit-text-stroke-color', '-webkit-text-stroke-width',
  'accent-color', 'clip-rule', 'color-interpolation', 'color-interpolation-filters', 'dominant-baseline', 'font-palette',
  'font-variant-emoji', 'hanging-punctuation', 'math-depth', 'math-shift', 'math-style', 'print-color-adjust',
  'ruby-align', 'ruby-position', 'scrollbar-color', 'text-autospace', 'text-decoration-skip-ink', 'text-emphasis-color',
  'text-emphasis-position', 'text-emphasis-style', 'text-spacing-trim', '-webkit-line-break', '-webkit-tap-highlight-color',
]);

/**
 * What a picture leaves out: what moves by itself, what ties an element to others by name, the pointer's
 * shape (the editor sets it while it is on), the path of a shape (its own attribute holds it), and the
 * properties that say a side by the direction of the text, each of which has a twin that says it by the
 * side of the page.
 */
const SKIPPED_STYLES = /^(?:animation|transition|cursor$|anchor-|position-anchor|position-try|position-visibility|view-transition|view-timeline|scroll-timeline|container-name|will-change|d$)|(?:^|-)(?:block|inline)(?:-|$)/;

/**
 * What says how an element moves by itself: its transitions and animations. A picture leaves them out, since they
 * do not show at rest, so they are kept apart (`Look.moves`), to tell a change of them from no change at all.
 */
const MOTION = [
  'transition-property', 'transition-duration', 'transition-timing-function', 'transition-delay', 'transition-behavior',
  'animation-name', 'animation-duration', 'animation-timing-function', 'animation-delay', 'animation-iteration-count',
  'animation-direction', 'animation-fill-mode', 'animation-play-state', 'animation-composition',
];

/** Elements that are left out of a picture altogether. */
const DROPPED = new Set(['script', 'style', 'link', 'meta', 'base', 'title', 'template', 'noscript', 'slot']);
/** Elements that would load or run something: a picture has an empty box of their size in their place. */
const BOXED = new Set(['iframe', 'frame', 'object', 'embed', 'video', 'audio', 'portal']);
/** The attributes a picture keeps on an element of a page. Everything about its look is in its style. */
const KEPT = new Set([
  'alt', 'src', 'srcset', 'sizes', 'width', 'height', 'colspan', 'rowspan', 'span', 'type', 'placeholder', 'rows', 'cols',
  'open', 'dir', 'lang', 'start', 'reversed', 'disabled', 'multiple', 'size',
]);

/** An attribute that could run a script: a handler of an event, or an address that is a script. */
function unsafe(attribute: Attr): boolean {
  return attribute.name.startsWith('on') || /^\s*javascript:/i.test(attribute.value);
}

/** Where the browser's own styles are read: elements that no style sheet of the page reaches. */
let bench: ShadowRoot | null = null;
const defaults = new Map<string, Map<string, string>>();

/** The styles the browser gives an element of a kind by itself, read once for each kind. */
function defaultsFor(tag: string, svg: boolean, type: string): Map<string, string> {
  const key = `${svg ? 'svg ' : ''}${tag} ${type}`;
  const known = defaults.get(key);
  if (known) return known;
  if (!bench?.host.isConnected) {
    const host = document.createElement('div');
    host.style.cssText = 'all:initial;display:none';
    (document.querySelector(HOST_TAG) ?? document.documentElement).append(host);
    bench = host.attachShadow({ mode: 'open' });
  }
  let probe: Element;
  let outer: Element;
  if (svg) {
    probe = document.createElementNS(SVG, tag);
    outer = tag === 'svg' ? probe : document.createElementNS(SVG, 'svg');
    if (outer !== probe) outer.append(probe);
  } else {
    probe = outer = document.createElement(tag);
    if (type) probe.setAttribute('type', type);
  }
  bench.append(outer);
  const style = getComputedStyle(probe);
  const values = new Map<string, string>();
  for (const name of style) values.set(name, style.getPropertyValue(name));
  outer.remove();
  defaults.set(key, values);
  return values;
}

/** The styles of an element that the browser would not give it by itself. */
function stylesOf(style: CSSStyleDeclaration, base: Map<string, string>, parent: CSSStyleDeclaration | null): string {
  let text = '';
  for (const name of style) {
    if (SKIPPED_STYLES.test(name)) continue;
    const value = style.getPropertyValue(name);
    // What a parent hands down is written where the child differs from it, even with the browser's own value.
    if (value === base.get(name) && !(INHERITED.has(name) && (!parent || parent.getPropertyValue(name) !== value))) continue;
    text += `${name}:${value};`;
  }
  return text;
}

class TooLarge extends Error {}

/** How far the taking of one picture has come. */
interface Taking {
  elements: number;
  /** About how much has been written so far. */
  size: number;
  /** What tells this look from another one. */
  mark: string[];
  /** The transitions and animations of each element, in the same order. */
  moves: string[];
  /** The element the picture is of. */
  root: Element;
  /** The numbers the page draws with counters, read the first time the picture meets one. */
  counters: CounterBook | null;
}

/** The text a `content` value writes: its words, and the numbers of its counters as the page draws them. */
function written(content: string, original: Element, which: '::before' | '::after', taking: Taking): string {
  const match = /^"((?:[^"\\]|\\.)*)"$/.exec(content);
  if (match) return unescaped(match[1]);
  if (!content.includes('counter')) return '';
  taking.counters ??= new CounterBook(taking.root);
  return taking.counters.text(content, original, which);
}

/** A span that draws what an element's `::before` or `::after` draws, or null when it draws nothing. */
function pseudo(original: Element, which: '::before' | '::after', own: CSSStyleDeclaration, taking: Taking): HTMLElement | null {
  const style = getComputedStyle(original, which);
  const content = style.getPropertyValue('content');
  if (!content || content === 'none' || content === 'normal' || style.getPropertyValue('display') === 'none') return null;
  const copy = document.createElement('span');
  const styles = stylesOf(style, defaultsFor('span', false, ''), own);
  copy.setAttribute('style', `${styles}animation:none;transition:none;`);
  copy.textContent = written(content, original, which, taking);
  taking.mark.push(`<${which}>${styles}${copy.textContent}`);
  return copy;
}

/** Copies an element and what is in it for a picture, with every style written on it. Null for what a picture leaves out. */
function copyElement(original: Element, parent: CSSStyleDeclaration | null, taking: Taking): Element | null {
  const name = original.localName;
  if (DROPPED.has(name) || inUi(original) || original.hasAttribute(CLONE_ATTR)) return null;
  const style = getComputedStyle(original);
  if (style.getPropertyValue('display') === 'none') return null;
  if (++taking.elements > MAX_ELEMENTS) throw new TooLarge();

  const svg = original.namespaceURI === SVG;
  const canvas = !svg && name === 'canvas';
  // An element the page defined itself would start up again as a copy: a plain one stands in for it.
  const tag = svg ? name : canvas ? 'img' : BOXED.has(name) ? 'div' : name.includes('-') ? 'span' : name;
  const type = !svg && (tag === 'input' || tag === 'button') ? (original.getAttribute('type') ?? '') : '';
  const copy = svg ? document.createElementNS(SVG, tag) : document.createElement(tag);

  for (const attribute of [...original.attributes]) {
    const key = attribute.name;
    if (unsafe(attribute) || key === 'style' || key === 'class' || key.startsWith('data-')) continue;
    // Inside a drawing, what the shapes are is in their attributes. An element that stands in for another takes none of its attributes.
    if (svg || (KEPT.has(key) && tag === name)) copy.setAttribute(key, attribute.value);
  }
  if (canvas) {
    try {
      copy.setAttribute('src', (original as HTMLCanvasElement).toDataURL());
    } catch {
      // A canvas that holds pictures from another site cannot be read: its box stays empty.
    }
  }
  if (original instanceof HTMLInputElement && !['password', 'file', 'hidden'].includes(original.type)) {
    copy.setAttribute('value', original.value);
    if (original.checked) copy.setAttribute('checked', '');
  }
  if (original instanceof HTMLOptionElement && original.selected) copy.setAttribute('selected', '');

  const styles = stylesOf(style, defaultsFor(tag, svg, type), parent);
  if ((taking.size += styles.length) > MAX_HTML) throw new TooLarge();
  copy.setAttribute('style', `${styles}animation:none;transition:none;`);
  // An element in the middle of a movement looks different at every moment: only what it is counts.
  const moving = typeof original.getAnimations === 'function' && original.getAnimations().length > 0;
  taking.mark.push(`<${name} ${original.getAttribute('class') ?? ''}>${moving ? '' : styles}`);
  taking.moves.push(MOTION.map((property) => style.getPropertyValue(property)).join(' '));

  if (canvas || BOXED.has(name)) return copy;
  if (original instanceof HTMLTextAreaElement) {
    copy.textContent = original.value;
    return copy;
  }
  const before = svg ? null : pseudo(original, '::before', style, taking);
  if (before) copy.append(before);
  for (const child of original.childNodes) {
    if (child instanceof Text) {
      copy.append(child.data);
      taking.mark.push(child.data);
    } else if (child instanceof Element) {
      const nested = copyElement(child, style, taking);
      if (nested) copy.append(nested);
    }
  }
  const after = svg ? null : pseudo(original, '::after', style, taking);
  if (after) copy.append(after);
  taking.mark.push('</>');
  return copy;
}

/** A short name for a long text: two looks with the same one are the same look. */
function digest(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${(b >>> 0).toString(36)}${(a >>> 0).toString(36)}${text.length.toString(36)}`;
}

/** Takes a picture of an element as it is now. Null when it is not drawn, or too large to take. */
export function takeLook(element: HTMLElement): Look | null {
  const box = element.getBoundingClientRect();
  if (!box.width || !box.height) return null;
  // Counted before anything is read: a large part of a page is turned down at once.
  if (element.getElementsByTagName('*').length >= MAX_ELEMENTS * 2) return null;
  const taking: Taking = { elements: 0, size: 0, mark: [], moves: [], root: element, counters: null };
  let copy: Element | null;
  try {
    // The outermost element is written out in full: where the picture is shown, nothing is handed down to it.
    copy = copyElement(element, null, taking);
  } catch (error) {
    if (error instanceof TooLarge) return null;
    throw error;
  }
  if (!copy) return null;
  // It is shown in a place of its own, so what placed it among its neighbours goes.
  copy.setAttribute('style', `${copy.getAttribute('style') ?? ''}margin:0;position:relative;inset:auto;float:none;transform:none;translate:none;rotate:none;scale:none;`);
  const html = copy.outerHTML;
  if (html.length > MAX_HTML) return null;
  return {
    html,
    width: Math.round(box.width * 100) / 100,
    height: Math.round(box.height * 100) / 100,
    mark: digest(taking.mark.join('')),
    moves: digest(taking.moves.join('\n')),
  };
}

/**
 * Whether an element looks now as it did in a picture of it (`like`), and, when it does, whether it moves otherwise
 * than it did then (`moved`): its transitions or animations changed, which the picture does not show.
 */
export function compareLook(element: HTMLElement, look: Look): { like: boolean; moved: boolean } {
  const now = takeLook(element);
  const like = now?.mark === look.mark;
  return { like, moved: like && look.moves !== undefined && now?.moves !== look.moves };
}

/**
 * The colour a picture is laid on: that of the nearest element around it that paints one. The page
 * around the element may have moved since the picture was taken, into the room it took then, and
 * would show through a picture that has no ground of its own.
 */
export function groundOf(element: Element): string {
  for (let at = element.parentElement; at; at = at.parentElement) {
    const color = getComputedStyle(at).backgroundColor;
    if (color && color !== 'transparent' && !/^rgba\(.*,\s*0\)$/.test(color)) return color;
  }
  return 'Canvas';
}

/**
 * Builds the element that shows a picture, to be put where it is shown. Building it is the slow
 * part, so it can be done ahead of the moment it is wanted. The picture came back from the hub,
 * so nothing in it is trusted to be what `takeLook` wrote: anything that could run or load a page
 * is taken out again.
 */
export function lookElement(look: Look): HTMLElement {
  const holder = document.createElement('div');
  // A picture, not a part of the page: nothing in it is read out or reached.
  holder.setAttribute(LOOK_ATTR, '');
  holder.setAttribute('aria-hidden', 'true');
  // Nothing of the editor's own styles reaches the picture, and nothing is handed down to it.
  holder.style.cssText = `all:initial;display:block;width:${look.width}px;height:${look.height}px;pointer-events:none;`;
  const root = holder.attachShadow({ mode: 'open' });
  const parsed = new DOMParser().parseFromString(`<body>${look.html}</body>`, 'text/html');
  for (const element of [...parsed.body.querySelectorAll('*')]) {
    if (DROPPED.has(element.localName) || BOXED.has(element.localName)) {
      element.remove();
      continue;
    }
    for (const attribute of [...element.attributes]) if (unsafe(attribute)) element.removeAttribute(attribute.name);
  }
  root.append(...parsed.body.childNodes);
  return holder;
}
