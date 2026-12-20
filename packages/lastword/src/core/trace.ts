import type { SourceRange } from '../shared/protocol.js';
import { NON_COPY_ATTRIBUTES, rangeOf } from './analyze.js';
import { type Node, normalizeText, someNode, stringValue } from './ast.js';
import { type Files, componentName, componentOf, namesComponent } from './components.js';
import { parseStamp, stampableName } from './stamp.js';
import {
  type Binding,
  type Tree,
  FUNCTIONS,
  WRAPPERS,
  attributeName,
  bindingOf,
  declares,
  elementOfAttribute,
  fragmentElement,
  hostElement,
  isCalled,
  isMapCall,
  isMember,
  keyName,
  mapCallOf,
  memberName,
  nameOf,
  outside,
  readName,
  readsArguments,
  returnsOf,
  tagOf,
  unwrap,
  usesOf,
  within,
  writes,
} from './tree.js';

/**
 * Follows the text an element shows back to the one string in the code it is read from.
 *
 * The page names the element that holds a text node (its stamp) and the elements that
 * rendered it, nearest first. Those are the element's ancestors on the page, not the
 * code its text came through: a layout that was handed a menu is an ancestor of every
 * text below it, a shared component's own words included. So a string is never taken
 * for the source because some element around the text was handed it. What is followed
 * is the expression the element itself shows, one name at a time:
 *
 * - a `const` whose value is written out in the file, as a string, an object or a list;
 * - a property of such an object, read by its name;
 * - the item of a `list.map((item) => …)` callback, which is one of the list's items;
 * - a prop of the component the element is written in. Its value is what the element
 *   that rendered that component wrote for it, and that element is the first one in
 *   the chain outside the component. It must be written with the component's own name,
 *   imported from the component's file or declared beside it.
 *
 * Anything else is a reason to stop: an import, a call, a spread, a `let`, a value
 * that is used for something besides being read, a component that renders itself or
 * its children. The place is certain only when every text node the element can show
 * leads to written strings, and exactly one of those holds the words.
 *
 * The words are then rewritten wherever the code uses them, so they must be copy and
 * nothing else: no name they were read through may be used for more than showing them
 * (`usedOtherwise`). And a prop is only as certain as the element found to have rendered
 * the component: see `instance`.
 *
 * Every stop says what would be written wrongly without it. How a file is read for this is
 * in `tree.ts`, and which function an element of a component names is in `components.ts`.
 */

/**
 * A name a value was read through. Whatever else the code does with that name must leave the words
 * alone: words that are compared, handed on or used to build something are more than copy.
 */
interface Via {
  tree: Tree;
  binding: Binding;
  /** The use of the name that was followed. */
  use: Node;
  /** How the words are reached from what the name holds: property names, and `*` for an item of a list. */
  path: string[];
}

/** What an expression may be, as far as the code says. */
type Value =
  | { kind: 'text'; node: Node; tree: Tree; via?: Via[] }
  | { kind: 'object' | 'array'; node: Node; frame: Frame; via?: Via[] }
  | { kind: 'props'; element: Node; frame: Frame; via?: Via[] }
  | { kind: 'none'; via?: Via[]; missing?: true }
  | { kind: 'some'; options: Value[] };
type Text = Extract<Value, { kind: 'text' }>;
/**
 * What a value can put in an element: a written string, or nothing. Nothing is kept only when it was read
 * through a name (`B.subtitle`, not written): what holds it could be given these words, like a string.
 */
type Leaf = Text | Extract<Value, { kind: 'none' }>;

/** Where code is read: in a file, while the element at this place of the chain was rendered. */
interface Frame {
  tree: Tree;
  at: number;
}

/** An element of the chain, as the code has it now. */
interface Located {
  tree: Tree;
  node: Node;
}

/** A value that puts no text on the page: nothing, `null`, a boolean. */
const NONE: Value = { kind: 'none' };
/** A property that is not written: `undefined`, which shows nothing, but is not nothing to a prop (see `attribute`). */
const MISSING: Value = { kind: 'none', missing: true };
/** Enough for a long list; a loop in the code ends here too. */
const MAX_STEPS = 10_000;
/** Names that lead to names that lead to names: far deeper than copy is kept. */
const MAX_DEPTH = 100;
/** Properties of a list's items that name or point at something rather than say it. */
const NON_COPY_KEYS = /^(id|key|slug|href|src|url|className|class|style)$/;
/** Expressions whose value is a number, a string or a boolean, whatever they are made of. */
const PRIMITIVES = new Set(['NumericLiteral', 'BigIntLiteral', 'BinaryExpression', 'UnaryExpression', 'UpdateExpression']);
/** Attributes of an element of the page whose words are read by a person, or to them. Others name, point at or hold something. */
const COPY_ATTRIBUTES = /^(title|alt|placeholder|label|summary|abbr|content|aria-(label|description|roledescription|valuetext|placeholder))$/;
/** What an element passes through, unread, on its way into the element, fragment or condition that holds it. */
const CARRIERS = new Set(['JSXFragment', 'JSXExpressionContainer', 'LogicalExpression', ...WRAPPERS]);

/**
 * Where the text an element shows is written, when following the code from the element leads there without doubt.
 * @param stamps the element that holds the text, then the elements that rendered it, nearest first
 * @param wanted the text, with its white space normalized
 */
export function traceText(files: Files, stamps: string[], wanted: string): SourceRange | null {
  try {
    return follow(new Tracer(files, stamps), wanted);
  } catch {
    // Code too deep to follow is code this is not sure of.
    return null;
  }
}

function follow(tracer: Tracer, wanted: string): SourceRange | null {
  const shown = tracer.element(0);
  // The stamp must lead to an element of the page. A component's stamp reaches the page when it hands its
  // props on to an element, and what is written between that component's tags is not what the element holds.
  if (!shown || !hostElement(shown.node)) return null;
  const frame: Frame = { tree: shown.tree, at: 0 };
  const leaves: Leaf[] = [];
  // Every text node the element holds comes from one of its children; each must be accounted for.
  for (const child of shown.node.children as Node[]) {
    // Words written between the tags are text nodes of their own, and `resolve` looks at them before this.
    if (child.type === 'JSXText') continue;
    // An element of the page holds its own text nodes.
    if (child.type === 'JSXElement' && hostElement(child)) continue;
    // A component or a fragment may put text straight into the element.
    if (child.type !== 'JSXExpressionContainer') return null;
    const expression = child.expression as Node;
    if (expression.type === 'JSXEmptyExpression') continue;
    // An expression whose text is not all written out: the words on the page may come from it.
    const found = tracer.rendered(expression, frame);
    if (!found) return null;
    for (const leaf of found) leaves.push(leaf);
  }
  const holding = leaves.filter((leaf): leaf is Text => leaf.kind === 'text' && normalizeText(stringValue(leaf.node) ?? '') === wanted);
  // Two strings with these words: the page does not say which of them it shows.
  if (new Set(holding.map((leaf) => leaf.node)).size !== 1) return null;
  const { node, tree } = holding[0];
  if (!isCopy(tree, node)) return null;
  // The words may reach the element along more than one way; each way's uses are followed ones.
  const vias = holding.flatMap((one) => one.via ?? []);
  const followed = new Set(vias.map((via) => via.use));
  if (vias.some((via) => usedOtherwise(via, followed))) return null;
  // What holds any string the element may show, or a nothing it may show, must be only read: code that is handed
  // it, or calls a method on it, may put these words into another of them (`Object.assign`, `unshift`), and the
  // page would then show that one while the one found here was written.
  const all = leaves.flatMap((one) => one.via ?? []);
  const read = new Set(all.map((via) => via.use));
  return all.some((via) => changedThrough(via, read)) ? null : rangeOf(node, tree.file);
}

class Tracer {
  private steps = 0;
  private depth = 0;
  private readonly located = new Map<number, Located | null>();
  /** Whether a component renders only what is its own, by its file, its place and the frame it is read in. */
  private readonly own = new Map<string, boolean>();
  /**
   * How many components' output is being checked (`rendersOwn`). A value then only has to be known not to be
   * an element, so `valueOf` takes a template with data in it, what can only be a number or a string, and an
   * element with a stamp of its own for nothing. Outside a check, each of them is a stop.
   */
  private checking = 0;

  constructor(
    private readonly files: Files,
    private readonly stamps: string[],
  ) {}

  /** The element at a place of the chain, as the code has it now. */
  element(at: number): Located | null {
    if (!this.located.has(at)) {
      const stamp = parseStamp(this.stamps[at] ?? '');
      // A name used in a namespace may be one declared there or one of the file: this does not tell them apart.
      // And `eval` can reach any name of its file without that name being written where it does: it may change
      // the words, or what holds them, out of sight.
      const tree = stamp ? this.files.tree(stamp.file) : null;
      const node = stamp && tree && !tree.namespaces && !tree.evaluates ? tree.elements.get(`${stamp.line}:${stamp.column}`) : undefined;
      this.located.set(at, tree && node ? { tree, node } : null);
    }
    return this.located.get(at)!;
  }

  /** The text nodes an expression between an element's tags can put in that element, or null when that is not known. */
  rendered(node: Node, frame: Frame): Leaf[] | null {
    const inner = unwrap(node);
    switch (inner.type) {
      case 'JSXElement':
        // An element of the page holds its own text; a component may put text here.
        return hostElement(inner) ? [] : null;
      case 'ConditionalExpression':
        return both(this.rendered(inner.consequent as Node, frame), this.rendered(inner.alternate as Node, frame));
      case 'LogicalExpression':
        return both(this.rendered(inner.left as Node, frame), this.rendered(inner.right as Node, frame));
      default:
        return leavesOf(this.evaluate(inner, frame));
    }
  }

  private evaluate(node: Node, frame: Frame): Value | null {
    if (++this.steps > MAX_STEPS || this.depth >= MAX_DEPTH) return null;
    this.depth++;
    try {
      return this.valueOf(node, frame);
    } finally {
      this.depth--;
    }
  }

  private valueOf(node: Node, frame: Frame): Value | null {
    // A type or parentheses around an expression: its value, one step further.
    if (WRAPPERS.has(node.type)) return this.evaluate(node.expression as Node, frame);
    switch (node.type) {
      case 'StringLiteral':
        return { kind: 'text', node, tree: frame.tree };
      case 'TemplateLiteral':
        if (stringValue(node) !== null) return { kind: 'text', node, tree: frame.tree };
        // Data is put into it, so the words on the page are not all written here. It is at least not an element.
        return this.checking ? NONE : null;
      case 'NullLiteral':
      case 'BooleanLiteral':
        return NONE;
      case 'JSXElement':
        // While a component's output is checked: an element with a stamp of its own is in the chain of whatever it renders.
        return this.checking && stamped(frame.tree, node) ? NONE : null;
      case 'ObjectExpression':
        return { kind: 'object', node, frame };
      case 'ArrayExpression':
        return { kind: 'array', node, frame };
      case 'Identifier':
        return this.read(node, frame);
      case 'MemberExpression':
      case 'OptionalMemberExpression': {
        const name = memberName(node);
        // Only a property read by its name is followed: `list[0]` and `object[key]` are not.
        const object = name === null ? null : this.evaluate(node.object as Node, frame);
        return object && this.member(object, name!);
      }
      case 'ConditionalExpression':
        return some([this.evaluate(node.consequent as Node, frame), this.evaluate(node.alternate as Node, frame)]);
      case 'LogicalExpression':
        return some([this.evaluate(node.left as Node, frame), this.evaluate(node.right as Node, frame)]);
      default:
        // A call, an import and the like may give anything. While a component's output is checked,
        // what can only be a number or a string holds no element.
        return this.checking && PRIMITIVES.has(node.type) ? NONE : null;
    }
  }

  // ---- A name: a `const`, or a parameter ----

  /** The value of a name, from where it is declared. */
  private read(id: Node, frame: Frame): Value | null {
    const binding = bindingOf(frame.tree, id.name as string, id);
    // A `let` or a `var` may be given another value anywhere; a function, a class or an import holds no value
    // written in this file; and a name declared twice in one scope may be either.
    const value = binding?.kind === 'const' ? this.constant(binding, id, frame) : binding?.kind === 'param' ? this.parameter(binding, id, frame) : null;
    return value && through(value, [{ tree: frame.tree, binding: binding!, use: id, path: [] }]);
  }

  private constant(binding: Binding, id: Node, frame: Frame): Value | null {
    const declarator = binding.declarator!;
    const declaration = binding.declaration!;
    // Taken out of a pattern, the name holds a part of what is written. With nothing written
    // (an item of `for…of`, `declare const`), it holds a value from elsewhere.
    if (declarator.id !== binding.id || !declarator.init || declaration.declare) return null;
    // Other modules use what is exported, and this reads none of them: they may compare the words, or change what holds them.
    if (frame.tree.up.get(declaration)?.parent.type === 'ExportNamedDeclaration') return null;
    const value = this.evaluate(declarator.init as Node, frame);
    return value && unchanged(frame.tree, binding, id, value) ? value : null;
  }

  private parameter(binding: Binding, id: Node, frame: Frame): Value | null {
    const fn = binding.fn!;
    const first = (fn.params as Node[])[0];
    // The first parameter is the item of `map` (the second is its place in the list), or a component's props.
    if (!first || !within(binding.id, first)) return null;
    const call = mapCallOf(frame.tree, fn);
    if (call) return this.item(binding, id, fn, call, frame);
    if (componentName(frame.tree, fn) !== undefined) return this.prop(binding, id, fn, frame);
    // A parameter of any other function is whatever its callers hand it.
    return null;
  }

  // ---- An item of a list, in a `map` callback ----

  /** The parameter of a `list.map(…)` callback: one of the list's items, or one property of it. */
  private item(binding: Binding, id: Node, fn: Node, call: Node, frame: Frame): Value | null {
    // The callback is handed the list itself as well: through it any item can be changed.
    if (reachesList(frame.tree, fn)) return null;
    const first = (fn.params as Node[])[0];
    let key: string | null = null;
    if (first.type === 'ObjectPattern') {
      const property = (first.properties as Node[]).find((one) => one.type === 'ObjectProperty' && one.value === binding.id);
      key = property ? keyName(property) : null;
      // Taken with a default, from deeper in the item, by a computed key or as the rest: not one property as written.
      if (key === null) return null;
    } else if (first !== binding.id) {
      // With a default, or taken apart as a list: not the item as written.
      return null;
    }
    const items = this.items(this.evaluate((call.callee as Node).object as Node, frame));
    const value = items && some(key === null ? items : items.map((one) => this.member(one, key!)));
    return value && unchanged(frame.tree, binding, id, value) ? value : null;
  }

  private items(list: Value | null): Value[] | null {
    if (list?.kind === 'some') {
      const all: Value[] = [];
      for (const option of list.options) {
        const found = this.items(option);
        if (!found) return null;
        all.push(...found);
      }
      return all;
    }
    // Only a list written out has items that are known.
    if (list?.kind !== 'array') return null;
    const all: Value[] = [];
    for (const element of list.node.elements as (Node | null)[]) {
      // A spread brings items from elsewhere.
      if (!element || element.type === 'SpreadElement') return null;
      const value = deeper(this.evaluate(element, list.frame), list.via, '*');
      if (!value) return null;
      all.push(value);
    }
    return all;
  }

  // ---- A property of an object, or of a component's props ----

  private member(value: Value, name: string): Value | null {
    switch (value.kind) {
      case 'some':
        return some(value.options.map((option) => this.member(option, name)));
      case 'object':
        return deeper(this.property(value.node, name, value.frame), value.via, name);
      case 'props':
        return deeper(this.attribute(value.element, name, value.frame), value.via, name);
      default:
        // A property of a string, of a list or of what is not known: not copy written out.
        return null;
    }
  }

  /** A property of an object written out in the code. */
  private property(object: Node, name: string, frame: Frame): Value | null {
    let match: Node | null = null;
    for (const property of object.properties as Node[]) {
      // A spread may bring the property, and a getter or a method runs code.
      if (property.type !== 'ObjectProperty') return null;
      const key = keyName(property);
      // A computed key may be this one, and `__proto__` hands the object another to take what it lacks from.
      if (key === null || key === '__proto__') return null;
      if (key !== name) continue;
      // Written twice, the later one counts, which a reader of the code may well not expect: neither is followed.
      if (match) return null;
      match = property;
    }
    // Not written, the property is `undefined`, which shows nothing.
    return match ? this.evaluate(match.value as Node, frame) : MISSING;
  }

  /** What an element wrote for one prop of the component it renders. */
  private attribute(element: Node, name: string, frame: Frame): Value | null {
    // What is written between the tags may be anything the component's caller rendered.
    if (name === 'children') return null;
    let match: Node | null = null;
    for (const attribute of (element.openingElement as Node).attributes as Node[]) {
      // A spread may bring the prop, or replace it.
      if (attribute.type !== 'JSXAttribute') return null;
      const key = attribute.name as Node;
      if (key.type !== 'JSXIdentifier' || key.name !== name) continue;
      // Written twice, the later one counts: neither is followed.
      if (match) return null;
      match = attribute;
    }
    // Not written is not nothing: `defaultProps`, set in any file that imports the component, may give it a value.
    if (!match) return null;
    const value = match.value as Node | null;
    // Written with no value, the prop is `true`, which shows nothing.
    if (!value) return NONE;
    if (value.type === 'StringLiteral') return { kind: 'text', node: value, tree: frame.tree };
    // An element as the value, or `{}` with nothing in it: not words.
    if (value.type !== 'JSXExpressionContainer' || (value.expression as Node).type === 'JSXEmptyExpression') return null;
    const given = this.evaluate(value.expression as Node, frame);
    // Nor is `undefined`, a property that is not written: the component's `defaultProps` give the prop their own
    // words in its place, and the page may be showing those rather than the string found here.
    return given && mayBeMissing(given) ? null : given;
  }

  // ---- A prop, and the element that rendered the component ----

  /** A prop of the component that holds the code: what the element that rendered it wrote. */
  private prop(binding: Binding, id: Node, fn: Node, frame: Frame): Value | null {
    const tree = frame.tree;
    // A component takes one parameter, its props: a function that takes more is called by code as well.
    if ((fn.params as Node[]).length !== 1 || rendersItself(tree, fn)) return null;
    if (reassigned(tree, fn)) return null;
    // Through `arguments` the props are read under no name: a comparison of these words, or code they are handed
    // to, would not be seen, and would no longer match them once they were retyped.
    if (readsArguments(tree, fn)) return null;
    const first = (fn.params as Node[])[0];
    if (first.type === 'ObjectPattern') {
      const properties = first.properties as Node[];
      // A component that takes its children, or whatever is left, may render another of itself from them.
      if (properties.some((one) => one.type !== 'ObjectProperty' || keyName(one) === null || keyName(one) === 'children')) return null;
      // A prop taken with a default, or from deeper inside one, is not what the element wrote.
      const property = properties.find((one) => one.value === binding.id);
      const props = property ? this.instance(fn, frame) : null;
      const value = props && this.member(props, keyName(property!)!);
      return value && unchanged(tree, binding, id, value) ? value : null;
    }
    if (first === binding.id) {
      // The props taken whole: each use must read one of them by its name, and never the children.
      for (const use of usesOf(tree, binding)) {
        if (!harmlessRead(tree, use)) return null;
        const name = memberName(tree.up.get(use)!.parent);
        if (name === null || name === 'children') return null;
      }
      return this.instance(fn, frame);
    }
    // The props taken with a default: not what the element wrote.
    return null;
  }

  /**
   * The props of the element that rendered a component. The elements in the chain after the
   * one being read that are written inside the component were rendered by it; the first
   * one that is not is the element that rendered it, and must name it.
   *
   * The page leaves out a stamp it has named already, and an element made by a call has none.
   * So another of the same component, rendered inside this one, reads on the page just like
   * this one. That is ruled out when the component renders nothing but its own elements and
   * values that are not elements, and the chain inside it goes out through its elements of
   * the page, each one written around the one before.
   */
  private instance(fn: Node, frame: Frame): Value | null {
    const here = this.element(frame.at);
    // The element being read is written inside the component, or the chain is not the one this code rendered.
    if (!here || here.tree !== frame.tree || !within(here.node, fn)) return null;
    let inner = here.node;
    for (let at = frame.at + 1; at < this.stamps.length; at++) {
      const found = this.element(at);
      // An element the code no longer has where the page named it: the chain is not this code's.
      if (!found) return null;
      if (found.tree === frame.tree && within(found.node, fn)) {
        // A component inside this one may render another of this one.
        if (!hostElement(found.node) || !within(inner, found.node)) return null;
        inner = found.node;
        continue;
      }
      // The first element outside must be one of this component, written straight into what React renders:
      // anything else may have rendered it, or read its props and rendered others.
      if (!namesComponent(this.files, found.tree, found.node, fn, frame.tree) || handedOn(this.files, found.tree, found.node)) return null;
      const props: Value = { kind: 'props', element: found.node, frame: { tree: found.tree, at } };
      return this.rendersOwn(fn, frame, here.node) ? props : null;
    }
    // The chain ends inside the component: nothing names the element that rendered it.
    return null;
  }

  /**
   * Whether a component, as it is rendered here, puts nothing on the page around `here` but
   * elements written in it and values that cannot be elements, and has no element that may
   * go without a stamp.
   */
  private rendersOwn(fn: Node, frame: Frame, here: Node): boolean {
    const key = `${frame.tree.file}:${fn.start}:${frame.at}`;
    const known = this.own.get(key);
    if (known !== undefined) return known;
    // Reading a prop while this is checked asks for this again: the answer is the one being worked out.
    this.own.set(key, true);
    this.checking++;
    let own = false;
    try {
      own = !mayGoUnstamped(frame.tree, fn) && this.placedAround(fn, frame, here) && returnsOf(fn).every((one) => this.ownContent(one, frame));
    } finally {
      this.checking--;
    }
    this.own.set(key, own);
    return own;
  }

  /** Whether what is put between the tags of the elements around `here` is the component's own. */
  private placedAround(fn: Node, frame: Frame, here: Node): boolean {
    const tree = frame.tree;
    return !someNode(fn.body as Node, (node) => {
      if (node.type === 'JSXSpreadChild' || isChildrenAttribute(tree, node)) return aroundHere(tree, node, fn, here);
      if (node.type === 'JSXExpressionContainer' && tree.up.get(node)?.key === 'children') {
        return aroundHere(tree, node, fn, here) && !this.ownContent(node.expression as Node, frame);
      }
      return false;
    });
  }

  /** Whether an expression a component renders is its own: an element written there, or a value that is not an element. */
  private ownContent(node: Node, frame: Frame): boolean {
    const inner = unwrap(node);
    switch (inner.type) {
      case 'JSXElement':
      case 'JSXFragment':
      case 'JSXEmptyExpression':
        // Written in the component: what it puts between its tags is looked at on its own.
        return true;
      case 'ConditionalExpression':
        return this.ownContent(inner.consequent as Node, frame) && this.ownContent(inner.alternate as Node, frame);
      case 'LogicalExpression':
        // What `&&` shows of its left side is a value that is not true: never an element.
        return (inner.operator === '&&' || this.ownContent(inner.left as Node, frame)) && this.ownContent(inner.right as Node, frame);
      case 'CallExpression':
      case 'OptionalCallExpression': {
        // Of calls, only `list.map` with a callback written there, whose returns are looked at in turn. Any `.map`
        // is taken for a list's: an object of the project's own whose `map` makes other elements is not looked for.
        const callback = (inner.arguments as Node[])[0];
        if (!isMapCall(inner) || !callback || !FUNCTIONS.has(callback.type)) return false;
        return returnsOf(callback).every((one) => this.ownContent(one, frame));
      }
      default:
        return leavesOf(this.evaluate(inner, frame)) !== null;
    }
  }
}

// ---- Values ----

function some(options: (Value | null)[]): Value | null {
  return options.every((option) => option !== null) ? { kind: 'some', options: options as Value[] } : null;
}

function both(a: Leaf[] | null, b: Leaf[] | null): Leaf[] | null {
  return a && b ? [...a, ...b] : null;
}

/** The strings a value can put on the page as text, or null when it could put something else there. */
function leavesOf(value: Value | null): Leaf[] | null {
  if (!value) return null;
  if (value.kind === 'text') return [value];
  if (value.kind === 'none') return value.via ? [value] : [];
  if (value.kind !== 'some') return null;
  const all: Leaf[] = [];
  for (const option of value.options) {
    const found = leavesOf(option);
    if (!found) return null;
    all.push(...found);
  }
  return all;
}

/** Whether a value may be a property that is not written. */
function mayBeMissing(value: Value): boolean {
  return value.kind === 'some' ? value.options.some(mayBeMissing) : value.kind === 'none' && value.missing === true;
}

/** The value, read through these names as well. */
function through(value: Value, vias: Via[]): Value {
  if (value.kind === 'some') return { kind: 'some', options: value.options.map((option) => through(option, vias)) };
  return { ...value, via: [...(value.via ?? []), ...vias] } as Value;
}

/** What is read from a value under a name (`*` for an item of a list), for each name the value was read through. */
function deeper(value: Value | null, vias: Via[] | undefined, name: string): Value | null {
  if (!value || !vias?.length) return value;
  return through(value, vias.map((via) => ({ ...via, path: [...via.path, name] })));
}

// ---- Words that are more than copy ----

/**
 * A string that says something, rather than one that names a class, a link or a key: written over, those change
 * what they name. The literals `analyze.ts` collects for a search leave out the same attributes, and `write.ts`
 * keeps its own list of the places that hold copy (`holdsCopy`) for a place that only a search found.
 */
function isCopy(tree: Tree, node: Node): boolean {
  const link = tree.up.get(node);
  if (link?.parent.type === 'JSXAttribute') return !NON_COPY_ATTRIBUTES.test(attributeName(link.parent));
  if (link?.parent.type === 'ObjectProperty' && link.key === 'value') return !NON_COPY_KEYS.test(keyName(link.parent) ?? '');
  return true;
}

/**
 * Whether the code does more with the words, through a name they were read by, than the followed
 * uses do: compares them, hands them, or what holds them, to a function or a component, builds
 * something from them, exports them, or makes a type of them. Such words are more than copy.
 *
 * This is asked of the words that were chosen, for every name they were read through. `unchanged` asks
 * another thing of every name as it is read: that what it holds is what is written. Neither covers the other.
 */
function usedOtherwise(via: Via, followed: Set<Node>): boolean {
  const { tree, binding, path } = via;
  if (tree.types.has(binding.id.name as string)) return true;
  return usesOf(tree, binding).some((use) => {
    if (followed.has(use)) return false;
    const reached = reach(tree, use, path);
    // What holds the words is handed on, given a new value or has a method called on it (`includes`): the words go with it.
    return reached.other || reached.words.some((words) => !shows(tree, words));
  });
}

/**
 * Whether a use of a name may change what holds a string, or a nothing, at the end of the path: then another of
 * the strings the element may show could be made to hold the words. `unchanged` asks of a name as it is read that
 * nothing gives it, or what it holds, a new value; this asks it of every way the code can reach what it holds.
 */
function changedThrough(via: Via, followed: Set<Node>): boolean {
  const { tree, binding, path } = via;
  return usesOf(tree, binding).some((use) => !followed.has(use) && reach(tree, use, path).changed);
}

/** What a use of a name does with the words at the end of a path, and with what holds them on the way. */
interface Reached {
  /** Each place the words themselves are used. */
  words: Node[];
  /** Whether something that holds them is used otherwise than read, toward them or for something else. */
  other: boolean;
  /** Whether that use may change it: anything but looking at it (`looksOnly`). */
  changed: boolean;
}

/**
 * Follows a use of a name toward the words at the end of the path: one property or item at a time, and into the
 * callback of a `map` on a list that holds them, which is handed one item at a time. A property read under another
 * name is of something else, such as another property or a list's `length`, and is left there.
 */
function reach(tree: Tree, use: Node, path: string[]): Reached {
  const reached: Reached = { words: [], other: false, changed: false };
  const otherwise = (changed: boolean): void => {
    reached.other = true;
    reached.changed ||= changed;
  };
  const walk = (start: Node, steps: string[]): void => {
    let node = start;
    for (let at = 0; at < steps.length; at++) {
      const step = steps[at];
      node = outside(tree, node);
      const link = tree.up.get(node);
      // Used whole: handed to code that may do anything with it, unless it is only looked at.
      if (!link || link.key !== 'object' || !isMember(link.parent)) return otherwise(!looksOnly(tree, node));
      const member = link.parent;
      const name = readName(member);
      const another = name !== null && (step === '*' ? !/^\d+$/.test(name) : name !== step);
      // A list given another length, or another item, holds other words.
      if (writes(tree, outside(tree, member)) && (step === '*' || !another)) return otherwise(true);
      if (another || (name === null && isCalled(tree, member))) {
        // Read under another name, the use is of something else.
        if (!isCalled(tree, member)) return;
        // A method is handed what it is called on, and may read the words or change them (`includes`, `push`),
        // all but `map` with a callback written there that is handed one item and nothing else.
        const item = step === '*' && name === 'map' ? mappedItem(tree, tree.up.get(outside(tree, member))!.parent) : null;
        if (item === null) return otherwise(true);
        if (item) for (const one of usesOf(tree, item)) walk(one, steps.slice(at + 1));
        return;
      }
      node = member;
    }
    reached.words.push(node);
  };
  walk(use, path);
  return reached;
}

/**
 * The parameter for the item that a `list.map(…)` call hands the callback written there: null when that callback
 * may reach other items, or takes its item apart, and undefined when it takes no item.
 */
function mappedItem(tree: Tree, call: Node): Binding | null | undefined {
  const callback = (call.arguments as Node[])[0];
  if (!callback || !FUNCTIONS.has(callback.type) || reachesList(tree, callback)) return null;
  const first = (callback.params as Node[])[0];
  if (!first) return undefined;
  return first.type === 'Identifier' ? bindingOf(tree, first.name as string, first) : null;
}

/** Whether a `map` callback is handed the list itself as well (its third parameter), or reads it through `arguments`: through it any item can be changed. */
function reachesList(tree: Tree, callback: Node): boolean {
  const params = callback.params as Node[];
  return params.length > 2 || params.some((param) => param.type === 'RestElement') || readsArguments(tree, callback);
}

/**
 * Whether a value is only looked at where it stands, never handed on: shown by the page, tested, compared, or made
 * into a string. A condition or `||` hands its value on to what holds it, and is climbed.
 */
function looksOnly(tree: Tree, start: Node): boolean {
  for (let node = outside(tree, start); ; node = outside(tree, node)) {
    const link = tree.up.get(node);
    if (!link) return false;
    const { parent, key } = link;
    switch (parent.type) {
      case 'ConditionalExpression':
        if (key === 'test') return true;
        node = parent;
        continue;
      case 'LogicalExpression':
        node = parent;
        continue;
      case 'IfStatement':
      case 'WhileStatement':
      case 'DoWhileStatement':
      case 'ForStatement':
      case 'SwitchCase':
        return key === 'test';
      case 'SwitchStatement':
        return key === 'discriminant';
      // Only the names of its properties are handed to the loop.
      case 'ForInStatement':
        return key === 'right';
      case 'BinaryExpression':
      case 'TemplateLiteral':
        return true;
      case 'UnaryExpression':
        return parent.operator !== 'delete';
      case 'JSXExpressionContainer': {
        // Between the tags of an element of the page or a fragment, or in an attribute of an element of the page,
        // it is read by React alone. A ref is given its element.
        const holder = tree.up.get(parent);
        if (holder?.parent.type === 'JSXFragment') return true;
        if (holder?.parent.type === 'JSXElement') return hostElement(holder.parent) || fragmentElement(holder.parent);
        if (holder?.parent.type !== 'JSXAttribute' || attributeName(holder.parent) === 'ref') return false;
        const element = elementOfAttribute(tree, holder.parent);
        return element?.type === 'JSXElement' && hostElement(element);
      }
      default:
        return false;
    }
  }
}

/**
 * Whether the words an expression stands for are only shown, or only tested for being there.
 * `renderedInto` climbs the same way to ask the like of an element, and lets less through.
 */
function shows(tree: Tree, start: Node): boolean {
  for (let node = outside(tree, start); ; node = outside(tree, node)) {
    const link = tree.up.get(node);
    if (!link) return false;
    const { parent, key } = link;
    switch (parent.type) {
      case 'ConditionalExpression':
      case 'IfStatement':
        if (key === 'test') return true;
        if (parent.type === 'IfStatement') return false;
        node = parent;
        continue;
      case 'LogicalExpression':
      case 'TemplateLiteral':
        node = parent;
        continue;
      case 'BinaryExpression':
        if (parent.operator !== '+') return false;
        node = parent;
        continue;
      case 'UnaryExpression':
        return parent.operator === '!';
      case 'JSXExpressionContainer':
        return shownIn(tree, parent);
      default:
        return false;
    }
  }
}

/** Whether what is put in the code at this place is shown as words: between an element's tags, or in an attribute that says something. */
function shownIn(tree: Tree, container: Node): boolean {
  const link = tree.up.get(container);
  if (!link) return false;
  if (link.parent.type === 'JSXFragment') return true;
  // The text of an option or a text area is a value the page sends, and that of a script or a style is code.
  if (link.parent.type === 'JSXElement') return hostElement(link.parent) && !/^(option|textarea|script|style)$/.test(tagOf(link.parent));
  if (link.parent.type !== 'JSXAttribute') return false;
  const name = attributeName(link.parent);
  // A key tells React which item is which.
  if (name === 'key') return true;
  const element = elementOfAttribute(tree, link.parent);
  return element?.type === 'JSXElement' && hostElement(element) && COPY_ATTRIBUTES.test(name);
}

// ---- Names whose value may change ----

/**
 * Whether the rest of the code leaves a name's value as it is. A string cannot be changed, so it
 * may be used anywhere the name is not assigned anew. An object or a list could be changed by
 * whatever it is handed to: every other use must only read a property of it.
 */
function unchanged(tree: Tree, binding: Binding, followed: Node, value: Value): boolean {
  const plain = leavesOf(value) !== null;
  return usesOf(tree, binding).every((use) => use === followed || (plain ? !writes(tree, use) : harmlessRead(tree, use)));
}

/**
 * A use that reads a property and does nothing else with it: no method is called on the value,
 * and nothing read from it, however deep, is given a new value.
 */
function harmlessRead(tree: Tree, use: Node): boolean {
  const link = tree.up.get(use);
  if (!link || link.key !== 'object' || !isMember(link.parent)) return false;
  // A method may change what it is called on.
  const call = tree.up.get(link.parent);
  if (call && (call.parent.type === 'CallExpression' || call.parent.type === 'OptionalCallExpression') && call.key === 'callee') return false;
  for (let member = link.parent; ; ) {
    if (writes(tree, member)) return false;
    const above = tree.up.get(member);
    if (!above || above.key !== 'object' || !isMember(above.parent)) return true;
    member = above.parent;
  }
}

/** Whether a function declared by `function` is given another value under its name: then an element of that name renders that. */
function reassigned(tree: Tree, fn: Node): boolean {
  if (fn.type !== 'FunctionDeclaration' || !fn.id) return false;
  // The name as the code around the function sees it: elements are written with that one. Looked up from the
  // function's own name, a `var` of that name in a block of the function would be found instead, and what is
  // done outside to the function would not be seen.
  const self = bindingOf(tree, (fn.id as Node).name as string, fn);
  return !self || usesOf(tree, self).some((use) => writes(tree, use));
}

// ---- Another copy of the component on the page ----

/** Whether a component names itself: then an element of it may be rendered by another of it. */
function rendersItself(tree: Tree, fn: Node): boolean {
  const name = componentName(tree, fn);
  if (!name) return false;
  return someNode(fn, (node) => (node.type === 'Identifier' || node.type === 'JSXIdentifier') && node.name === name && node !== fn.id);
}

/**
 * Whether a component has an element of another component that may render without a stamp: one the
 * page never names (a provider, `Suspense`), or any, in a file that hands React's fragment to one.
 * A fragment itself renders only what is written between its tags.
 */
function mayGoUnstamped(tree: Tree, fn: Node): boolean {
  return someNode(fn.body as Node, (node) => node.type === 'JSXElement' && !hostElement(node) && !fragmentElement(node) && !stamped(tree, node));
}

/** Whether an element is certain to carry a stamp: one the page names, in a file that hands no component React's fragment. */
function stamped(tree: Tree, element: Node): boolean {
  return stampableName(nameOf(element)) !== null && (hostElement(element) || !tree.fragment);
}

/** Whether a node is the `children` attribute of an element of the page, which React renders between its tags. */
function isChildrenAttribute(tree: Tree, node: Node): boolean {
  if (node.type !== 'JSXAttribute' || (node.name as Node).name !== 'children') return false;
  const element = elementOfAttribute(tree, node);
  return element?.type === 'JSXElement' && hostElement(element);
}

/**
 * Whether what a component puts at this place would show on the page below `here` with no stamp
 * between: the nearest element around it that the page names is `here` or one around it, or
 * there is none in the component. An element of another component is named, and so is any other
 * element of the page, which would have to be written around the one before it in the chain: the
 * nesting `instance` asks of the chain inside the component.
 */
function aroundHere(tree: Tree, node: Node, fn: Node, here: Node): boolean {
  for (let link = tree.up.get(node); link && link.parent !== fn; link = tree.up.get(link.parent)) {
    const element = link.parent;
    if (element.type !== 'JSXElement' || stampableName(nameOf(element)) === null) continue;
    return hostElement(element) && within(here, element);
  }
  return true;
}

/**
 * Whether code other than React may read an element's props. A component it is written in, between
 * its tags or in an attribute, may read them (`Children.map`) and compare them, or render a copy with
 * others (`cloneElement`) that carries the same stamp, unless its code is seen to do nothing with
 * them but render them. An element kept in a name or handed to a function may be read wherever it goes.
 * Written straight into what a component returns, among elements of the page, fragments, conditions and
 * the callbacks of `list.map(…)`, it is read by React alone.
 */
function handedOn(files: Files, tree: Tree, element: Node, inside = new Set<Node>()): boolean {
  for (let node = element; ; ) {
    const link = tree.up.get(node);
    // Nothing above it is seen to render it.
    if (!link) return true;
    const { parent, key } = link;
    if (parent.type === 'JSXElement') {
      if (key !== 'children') return true;
      // Between the tags of a component: it is that component's to read, unless its code shows it only renders them.
      if (!hostElement(parent) && !fragmentElement(parent) && !onlyRenders(files, tree, parent, 'children', inside)) return true;
    } else if (parent.type === 'JSXAttribute') {
      // An element handed to another in an attribute: `node` is the attribute's value.
      const holder = elementOfAttribute(tree, parent);
      const name = attributeName(parent);
      if (!holder || holder.type !== 'JSXElement' || hostElement(holder) || !name || !onlyRenders(files, tree, holder, name, inside)) return true;
      node = holder;
      continue;
    } else if (parent.type === 'ConditionalExpression') {
      // An element as a condition is not rendered, and it is not known what else is done with it.
      if (key === 'test') return true;
    } else if (parent.type === 'ArrowFunctionExpression' || parent.type === 'ReturnStatement') {
      // Not what the function returns.
      if (parent.type === 'ArrowFunctionExpression' && key !== 'body') return true;
      let fn: Node | undefined = parent;
      while (fn && !FUNCTIONS.has(fn.type)) fn = tree.up.get(fn)?.parent;
      if (!fn || !tree.up.get(fn)) return true;
      // A callback of `map` returns into its list. Any `.map` is taken for a list's.
      const call = mapCallOf(tree, fn);
      if (call) {
        node = call;
        continue;
      }
      // What a component returns is rendered by React; a function that is called returns it to its caller.
      return !rendersOnly(tree, fn);
    } else if (!CARRIERS.has(parent.type)) {
      // Kept in a name, handed to a function, put in an object or a list: read wherever it goes.
      return true;
    }
    node = parent;
  }
}

/**
 * Whether a component that is handed an element in a prop can be seen to do nothing with it but render
 * it: its code is in the project, its file reads no element's props (`Children`, `cloneElement`, `.props`),
 * and wherever it uses that prop, it puts it straight between the tags of an element of the page or a
 * fragment, which is in turn read by React alone (`handedOn`), and so on out to what React renders.
 * @param inside the components whose code is being looked at: one met again hands the element round in a circle
 */
function onlyRenders(files: Files, tree: Tree, holder: Node, prop: string, inside: Set<Node>): boolean {
  // A component whose one function in the project is not found, or that may be another one at run time.
  const found = componentOf(files, tree, nameOf(holder));
  if (!found || found.tree.readsElements || found.tree.namespaces || found.tree.evaluates || reassigned(found.tree, found.fn)) return false;
  const { tree: home, fn } = found;
  if (inside.has(fn)) return false;
  // Through `arguments` the props can be read under no name.
  if (readsArguments(home, fn)) return false;
  const params = fn.params as Node[];
  // Taking no props, it does nothing with them.
  if (params.length === 0) return true;
  if (params.length !== 1) return false;
  const first = params[0];
  let uses: Node[];
  if (first.type === 'ObjectPattern') {
    const properties = first.properties as Node[];
    // A rest (`...props`) or a computed key may take the prop under another name.
    if (properties.some((one) => one.type !== 'ObjectProperty' || keyName(one) === null)) return false;
    const property = properties.find((one) => keyName(one) === prop);
    if (!property) return true;
    // Taken with a default, or taken apart (`{ children: { props } }`): more than rendered.
    if ((property.value as Node).type !== 'Identifier') return false;
    const binding = bindingOf(home, (property.value as Node).name as string, property.value as Node);
    if (!binding) return false;
    uses = usesOf(home, binding);
  } else if (first.type === 'Identifier') {
    const binding = bindingOf(home, first.name as string, first);
    if (!binding) return false;
    uses = [];
    for (const use of usesOf(home, binding)) {
      // The props handed on whole, or read by a name the code does not say: the prop may be among what is read.
      const link = home.up.get(use);
      if (!link || link.key !== 'object' || !isMember(link.parent) || readName(link.parent) === null) return false;
      if (readName(link.parent) === prop) uses.push(link.parent);
    }
  } else {
    return false;
  }
  inside.add(fn);
  try {
    return uses.every((use) => {
      const into = renderedInto(home, use);
      // The element it is put in may be handed in turn to a component that reads that element's props, and so
      // the element first handed (`cloneElement` one component further away).
      return into === 'tested' || (into !== null && !handedOn(files, home, into, inside));
    });
  } finally {
    inside.delete(fn);
  }
}

/**
 * The element of the page or the fragment an expression is put straight between the tags of, `tested` when it
 * is only tested, or null when it goes anywhere else. It climbs as `shows` does, but not through a template or
 * `+`, which would make the element a string.
 */
function renderedInto(tree: Tree, start: Node): Node | 'tested' | null {
  for (let node = outside(tree, start); ; node = outside(tree, node)) {
    const link = tree.up.get(node);
    if (!link) return null;
    const { parent, key } = link;
    if (parent.type === 'ConditionalExpression' || parent.type === 'IfStatement') {
      if (key === 'test') return 'tested';
      if (parent.type === 'IfStatement') return null;
    } else if (parent.type === 'UnaryExpression') {
      return parent.operator === '!' ? 'tested' : null;
    } else if (parent.type === 'JSXExpressionContainer') {
      const holder = tree.up.get(parent);
      if (holder?.key !== 'children') return null;
      return holder.parent.type === 'JSXFragment' || hostElement(holder.parent) || fragmentElement(holder.parent) ? holder.parent : null;
    } else if (parent.type !== 'LogicalExpression') {
      return null;
    }
    node = parent;
  }
}

/**
 * Whether a function is a component the file only names in its elements, or exports: nothing in the file calls it
 * or hands it on. What imports an export is taken to render it as a component; a module that calls it instead,
 * and reads what it returns, is not looked for.
 */
function rendersOnly(tree: Tree, fn: Node): boolean {
  const link = tree.up.get(fn)!;
  if (link.parent.type === 'ExportDefaultDeclaration') return true;
  const declaration = fn.type === 'FunctionDeclaration';
  const id = declaration ? (fn.id as Node | null) : link.parent.type === 'VariableDeclarator' && link.key === 'init' ? (link.parent.id as Node) : null;
  // The name as the code around the function sees it (see `reassigned`).
  const binding = id?.type === 'Identifier' ? bindingOf(tree, id.name as string, declaration ? fn : id) : null;
  if (!binding || !declares(binding, fn)) return false;
  return usesOf(tree, binding).every((use) => /^Export(Specifier|DefaultDeclaration)$/.test(tree.up.get(use)?.parent.type ?? ''));
}
