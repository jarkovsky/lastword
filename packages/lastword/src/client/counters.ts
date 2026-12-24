import { inUi } from './dom.js';

/**
 * The numbers a page draws with CSS counters, for a picture of an element. The browser tells a script
 * what `content` says (`counter(step)`), never the number it draws, so the number is worked out again
 * from the page: every `counter-reset`, `counter-increment` and `counter-set` before the element, in
 * the order the browser meets them, and who each counter belongs to.
 *
 * A picture that shows a wrong number is worse than one that shows none. Wherever the page holds
 * something whose effect on a counter is not certain, that counter is given up and a pseudo-element
 * that draws it is pictured without its text:
 * - `list-item`, the counter of lists: what a browser gives it in `content` is its own, and differs
 *   from the numbers it draws beside the items (a `value` or `reversed` list shows that);
 * - a counter drawn in a style the page may have defined itself (`@counter-style`), or in one not drawn here;
 * - a counter drawn where none is set, a `reversed()` one, or one set from a `::marker`;
 * - a counter set inside an element with `display: contents`, whose children count where it stands;
 * - a counter set on a `::before` or `::after` of an image, a field or anything else that draws no such box;
 * - every counter, when an element before or around the pictured one has a shadow root of its own,
 *   whose counting is out of sight. A closed shadow root cannot be seen by a script at all.
 */

type Which = '::before' | '::after';

/** A part of a `content` value: words, or a counter and how it is drawn. */
type Part = string | { name: string; style: string; separator: string | null };

/** The element, or the pseudo-element of an element, that a counter belongs to. */
type Owner = Element | { of: Element };

interface Counter {
  name: string;
  owner: Owner;
  value: number;
}

/** Elements on which the browser draws no `::before` or `::after`. */
const REPLACED = new Set(['img', 'input', 'select', 'textarea', 'video', 'audio', 'iframe', 'canvas', 'object', 'embed', 'br', 'wbr']);

export const SVG = 'http://www.w3.org/2000/svg';

/** Whether a `::before` or `::after`, by its computed style, draws nothing. */
export function drawsNothing(style: CSSStyleDeclaration): boolean {
  const content = style.getPropertyValue('content');
  return !content || content === 'none' || content === 'normal' || style.getPropertyValue('display') === 'none';
}

/** The browser's own symbols for the counter styles a page cannot define again. */
const SYMBOLS: Record<string, string> = { disc: '•', circle: '◦', square: '▪', none: '' };

/** Reads the text inside quotes as CSS writes it, escapes and all. */
export function unescaped(text: string): string {
  return text.replace(/\\([0-9a-f]{1,6}) ?|\\(.)/gi, (_, code: string, char: string) => (code ? String.fromCodePoint(parseInt(code, 16)) : char));
}

/** The parts of a `content` value as the browser reports it, or null when it holds something else: quotes, images, attributes. */
function partsOf(content: string): Part[] | null {
  const parts: Part[] = [];
  let rest = content.trim();
  const take = (pattern: RegExp): RegExpExecArray | null => {
    const match = pattern.exec(rest);
    if (match) rest = rest.slice(match[0].length).trimStart();
    return match;
  };
  const STRING = /^"((?:[^"\\]|\\.)*)"/;
  const NAME = /^-?[_a-zA-Z][-_a-zA-Z0-9]*/;
  while (rest) {
    // What follows a slash is the text read out in place of what is drawn.
    if (take(/^\//)) break;
    const words = take(STRING);
    if (words) {
      parts.push(unescaped(words[1]));
      continue;
    }
    const call = take(/^(counters?)\(\s*/);
    if (!call) return null;
    const name = take(NAME);
    if (!name) return null;
    let separator: string | null = null;
    if (call[1] === 'counters') {
      const between = take(/^,\s*/) && take(STRING);
      if (!between) return null;
      separator = unescaped(between[1]);
    }
    let style = 'decimal';
    if (take(/^,\s*/)) {
      const named = take(NAME);
      if (!named) return null;
      style = named[0];
    }
    if (!take(/^\)/)) return null;
    parts.push({ name: name[0], style, separator });
  }
  return parts;
}

/** The names and numbers of a `counter-reset`, `counter-increment` or `counter-set`, or null when it is one this cannot follow. */
function pairsOf(value: string, step: number): [string, number][] | null {
  if (!value || value === 'none') return [];
  if (value.includes('(')) return null;
  const pairs: [string, number][] = [];
  for (const token of value.trim().split(/\s+/)) {
    if (/^[-+]?\d+$/.test(token) && pairs.length) pairs[pairs.length - 1][1] = Number(token);
    else pairs.push([token, step]);
  }
  return pairs;
}

/** The names a counter property touches, however it is written. */
function namesIn(value: string): string[] {
  if (!value || value === 'none') return [];
  return value.match(/-?[_a-zA-Z][-_a-zA-Z0-9]*/g)?.filter((name) => name !== 'reversed') ?? [];
}

function roman(value: number): string {
  const numerals: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
  let text = '';
  for (const [size, numeral] of numerals) for (; value >= size; value -= size) text += numeral;
  return text;
}

function alphabetic(value: number): string {
  let text = '';
  for (; value > 0; value = Math.floor((value - 1) / 26)) text = String.fromCharCode(97 + ((value - 1) % 26)) + text;
  return text;
}

/** The counter styles that rules of the page define, or null when a style sheet of the page cannot be read. */
function definedStyles(): Set<string> | null {
  const names = new Set<string>();
  const read = (rules: CSSRuleList): void => {
    for (const rule of rules) {
      if (rule instanceof CSSCounterStyleRule) names.add(rule.name);
      else if (rule instanceof CSSImportRule) {
        if (rule.styleSheet) read(rule.styleSheet.cssRules);
      } else if ('cssRules' in rule) read((rule as CSSGroupingRule).cssRules);
    }
  };
  try {
    for (const sheet of [...document.styleSheets, ...document.adoptedStyleSheets]) read(sheet.cssRules);
  } catch {
    // A style sheet from another site keeps its rules to itself.
    return null;
  }
  return names;
}

/** A number as a counter style draws it, or null for a style this does not draw, or one the page may have defined itself. */
function drawn(value: number, style: string, defined: () => Set<string> | null): string | null {
  if (style === 'decimal') return String(value);
  if (style in SYMBOLS) return SYMBOLS[style];
  const ours = ['decimal-leading-zero', 'lower-roman', 'upper-roman', 'lower-alpha', 'upper-alpha', 'lower-latin', 'upper-latin'];
  if (!ours.includes(style)) return null;
  const page = defined();
  if (!page || page.has(style)) return null;
  if (style === 'decimal-leading-zero') return `${value < 0 ? '-' : ''}${String(Math.abs(value)).padStart(2, '0')}`;
  // Outside what a style can draw, the browser falls back to plain numbers.
  if (style.endsWith('roman')) return value >= 1 && value <= 3999 ? (style.startsWith('upper') ? roman(value).toUpperCase() : roman(value)) : String(value);
  return value >= 1 ? (style.startsWith('upper') ? alphabetic(value).toUpperCase() : alphabetic(value)) : String(value);
}

function parentOf(owner: Owner): Element | null {
  return owner instanceof Element ? owner.parentElement : owner.of;
}

/**
 * The counters of a page as they stand at each `::before` and `::after` inside one element, read once
 * for a picture of it. The page is followed in the order the browser counts in: an element, its
 * `::before`, its children, its `::after`. Elements that are not drawn count nothing.
 */
export class CounterBook {
  private readonly root: Element;
  /** The counters of what came last, which hands their numbers on. */
  private last: Counter[] = [];
  private readonly doubtful = new Set<string>(['list-item']);
  private lost = false;
  private done = false;
  private readonly found = new Map<Element, Partial<Record<Which, Counter[]>>>();
  private styles: Set<string> | null | undefined;

  constructor(root: Element) {
    this.root = root;
    if (root.getRootNode() !== document || !document.documentElement) this.lost = true;
    else this.visit(document.documentElement, [], null, false, root === document.documentElement);
    if (!this.done) this.lost = true;
  }

  /** The text a `content` value writes on an element of the picture, or '' when any of it cannot be known for certain. */
  text(content: string, element: Element, which: Which): string {
    const parts = partsOf(content);
    if (!parts) return '';
    let text = '';
    for (const part of parts) {
      if (typeof part === 'string') {
        text += part;
        continue;
      }
      const counters = this.found.get(element)?.[which]?.filter((counter) => counter.name === part.name);
      if (this.lost || this.doubtful.has(part.name) || !counters?.length) return '';
      const values = part.separator === null ? [counters[counters.length - 1].value] : counters.map((counter) => counter.value);
      const shown = values.map((value) => drawn(value, part.style, () => (this.styles === undefined ? (this.styles = definedStyles()) : this.styles)));
      if (shown.some((value) => value === null)) return '';
      text += shown.join(part.separator ?? '');
    }
    return text;
  }

  private doubt(style: CSSStyleDeclaration): void {
    for (const property of ['counter-reset', 'counter-increment', 'counter-set']) for (const name of namesIn(style.getPropertyValue(property))) this.doubtful.add(name);
  }

  /** What an element or pseudo-element starts with: its parent's counters, those its previous sibling began, with the numbers they have come to. */
  private inherit(parent: Counter[], sibling: Counter[] | null): Counter[] {
    const own = parent.map((counter) => ({ ...counter }));
    // A sibling's counter carries on only where the parent has none of that name: that is how the browser counts nested lists.
    const named = new Set(parent.map((counter) => counter.name));
    for (const counter of sibling ?? []) if (!named.has(counter.name)) own.push({ ...counter });
    for (const counter of own) {
      const source = this.last.find((other) => other.name === counter.name && other.owner === counter.owner);
      if (source) counter.value = source.value;
    }
    return own;
  }

  /** Begins a counter, in place of one that the element itself or a previous sibling began. */
  private begin(own: Counter[], name: string, value: number, owner: Owner, inContents: boolean): Counter {
    if (inContents) this.doubtful.add(name);
    const index = own.findLastIndex((counter) => counter.name === name);
    if (index >= 0 && parentOf(own[index].owner) === parentOf(owner)) own.splice(index, 1);
    const counter = { name, owner, value };
    own.push(counter);
    return counter;
  }

  /** Resets, then adds to, then sets: the order the browser applies them in. */
  private apply(own: Counter[], owner: Owner, style: CSSStyleDeclaration, inContents: boolean): void {
    const reset = pairsOf(style.getPropertyValue('counter-reset'), 0);
    const increment = pairsOf(style.getPropertyValue('counter-increment'), 1);
    const set = pairsOf(style.getPropertyValue('counter-set'), 0);
    if (!reset || !increment || !set) this.doubt(style);
    for (const [name, value] of reset ?? []) this.begin(own, name, value, owner, inContents);
    for (const [name, step] of increment ?? []) (own.findLast((counter) => counter.name === name) ?? this.begin(own, name, 0, owner, inContents)).value += step;
    for (const [name, value] of set ?? []) (own.findLast((counter) => counter.name === name) ?? this.begin(own, name, 0, owner, inContents)).value = value;
  }

  /** Follows one element and what is inside it. Returns its counters, or null when it is not drawn. */
  private visit(element: Element, parent: Counter[], sibling: Counter[] | null, inContents: boolean, inRoot: boolean): Counter[] | null {
    const style = getComputedStyle(element);
    const display = style.getPropertyValue('display');
    if (display === 'none') return null;
    if (element.shadowRoot && !inUi(element)) this.lost = true;
    const own = this.inherit(parent, sibling);
    if (display === 'contents') this.doubt(style);
    else this.apply(own, element, style, inContents);
    if (display.includes('list-item')) this.doubt(getComputedStyle(element, '::marker'));
    this.last = own;
    if (element.namespaceURI === SVG) {
      if (element === this.root) this.done = true;
      return own;
    }
    const inside = inContents || display === 'contents';
    let previous = this.pseudo(element, '::before', own, null, inside, inRoot);
    for (const child of element.children) {
      previous = this.visit(child, own, previous, inside, inRoot || child === this.root) ?? previous;
      if (this.done || this.lost) return own;
    }
    this.pseudo(element, '::after', own, previous, inside, inRoot);
    if (element === this.root) this.done = true;
    return own;
  }

  private pseudo(element: Element, which: Which, parent: Counter[], sibling: Counter[] | null, inContents: boolean, inRoot: boolean): Counter[] | null {
    const style = getComputedStyle(element, which);
    if (drawsNothing(style)) return null;
    const content = style.getPropertyValue('content');
    if (REPLACED.has(element.localName)) {
      this.doubt(style);
      return null;
    }
    const own = this.inherit(parent, sibling);
    this.apply(own, { of: element }, style, inContents);
    this.last = own;
    if (content.includes('counter')) {
      // A counter drawn where none was set begins one of its own, which counts on from there.
      for (const part of partsOf(content) ?? []) if (typeof part !== 'string' && !own.some((counter) => counter.name === part.name)) this.doubtful.add(part.name);
      if (inRoot) this.found.set(element, { ...this.found.get(element), [which]: own });
    }
    return own;
  }
}
