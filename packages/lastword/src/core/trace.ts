import type { SourceRange } from '../shared/protocol.js';
import { type Node, FUNCTIONS, WRAPPERS, hostElement, isMapCall, keyName, memberName, nameOf, normalizeText, rangeOf, returnsOf, someNode, stringValue, unwrap, within } from './ast.js';
import { type Files, componentName, componentOf } from './components.js';
import { isCopy } from './copy.js';
import { aroundHere, handedOn, isChildrenAttribute, mayGoUnstamped, rendersItself, stamped } from './rendering.js';
import { parseStamp } from './stamp.js';
import { type Binding, type Tree, bindingOf, mapCallOf, readsArguments, usesOf } from './tree.js';
import { changedThrough, harmlessRead, reachesList, reassigned, unchanged, usedOtherwise } from './uses.js';
import { type Frame, type Leaf, type Text, type Value, MISSING, NONE, both, deeper, leavesOf, mayBeMissing, some, through } from './values.js';

/**
 * Follows the text an element shows to the one string it is read from: through a `const`, a property, an item of
 * `list.map`, or a prop. Anything else stops. The page names an element's ancestors, not where its text came through.
 */

/** An element of the chain, as the code has it now. */
interface Located {
  tree: Tree;
  node: Node;
}

/** Enough for a long list; a loop in the code ends here too. */
const MAX_STEPS = 10_000;
/** Names that lead to names that lead to names: far deeper than copy is kept. */
const MAX_DEPTH = 100;
/** Expressions whose value is a number, a string or a boolean, whatever they are made of. */
const PRIMITIVES = new Set(['NumericLiteral', 'BigIntLiteral', 'BinaryExpression', 'UnaryExpression', 'UpdateExpression']);

/**
 * Where the text an element shows is written, when the code leads there without doubt.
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
  // A component may hand its stamp on to an element of its own, which does not hold what is between the component's tags.
  if (!shown || !hostElement(shown.node)) return null;
  const frame: Frame = { tree: shown.tree, at: 0 };
  const leaves: Leaf[] = [];
  for (const child of shown.node.children as Node[]) {
    // Looked at before this, by `ProjectIndex.resolve`.
    if (child.type === 'JSXText') continue;
    // An element of the page holds its own text nodes.
    if (child.type === 'JSXElement' && hostElement(child)) continue;
    // A component or a fragment may put text straight into the element.
    if (child.type !== 'JSXExpressionContainer') return null;
    const expression = child.expression as Node;
    if (expression.type === 'JSXEmptyExpression') continue;
    // Not all written out: the words on the page may come from here.
    const found = tracer.rendered(expression, frame);
    if (!found) return null;
    for (const leaf of found) leaves.push(leaf);
  }
  const holding = leaves.filter((leaf): leaf is Text => leaf.kind === 'text' && normalizeText(stringValue(leaf.node) ?? '') === wanted);
  // Two strings with these words: the page does not say which of them it shows.
  if (new Set(holding.map((leaf) => leaf.node)).size !== 1) return null;
  const { node, tree } = holding[0];
  if (!isCopy(tree, node)) return null;
  const vias = holding.flatMap((one) => one.via ?? []);
  const followed = new Set(vias.map((via) => via.use));
  if (vias.some((via) => usedOtherwise(via, followed))) return null;
  // Code that can change what holds any of them may put these words there (`Object.assign`, `unshift`):
  // the page would show that one, and this one would be written.
  const all = leaves.flatMap((one) => one.via ?? []);
  const read = new Set(all.map((via) => via.use));
  return all.some((via) => changedThrough(via, read)) ? null : rangeOf(node, tree.file);
}

class Tracer {
  private steps = 0;
  private depth = 0;
  private readonly located = new Map<number, Located | null>();
  /** The answers of `rendersOwn`. */
  private readonly own = new Map<string, boolean>();
  /** Above zero while only asking whether a value can be an element (`rendersOwn`), and not which words it holds. */
  private checking = 0;

  constructor(
    private readonly files: Files,
    private readonly stamps: string[],
  ) {}

  /** The element at a place of the chain, as the code has it now. */
  element(at: number): Located | null {
    if (!this.located.has(at)) {
      const stamp = parseStamp(this.stamps[at] ?? '');
      // A name in a namespace may be another of the same name, and `eval` may change what a name holds out of sight.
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
        // Data is put into it: the words are not all written here.
        return this.checking ? NONE : null;
      case 'NullLiteral':
      case 'BooleanLiteral':
        return NONE;
      case 'JSXElement':
        // Whatever an element with a stamp of its own renders has that stamp in its chain.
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
        // `object[key]` may read any property.
        const object = name === null ? null : this.evaluate(node.object as Node, frame);
        return object && this.member(object, name!);
      }
      case 'ConditionalExpression':
        return some([this.evaluate(node.consequent as Node, frame), this.evaluate(node.alternate as Node, frame)]);
      case 'LogicalExpression':
        return some([this.evaluate(node.left as Node, frame), this.evaluate(node.right as Node, frame)]);
      default:
        // A call, an import and the like may give anything.
        return this.checking && PRIMITIVES.has(node.type) ? NONE : null;
    }
  }

  // ---- A name: a `const`, or a parameter ----

  /** The value of a name, from where it is declared. */
  private read(id: Node, frame: Frame): Value | null {
    const binding = bindingOf(frame.tree, id.name as string, id);
    // A `let` or a `var` may be given another value anywhere, and an import holds one from another file.
    const value = binding?.kind === 'const' ? this.constant(binding, id, frame) : binding?.kind === 'param' ? this.parameter(binding, id, frame) : null;
    return value && through(value, [{ tree: frame.tree, binding: binding!, use: id, path: [] }]);
  }

  private constant(binding: Binding, id: Node, frame: Frame): Value | null {
    const declarator = binding.declarator!;
    const declaration = binding.declaration!;
    // Taken out of a pattern, it holds a part of what is written; with nothing written, a value from elsewhere.
    if (declarator.id !== binding.id || !declarator.init || declaration.declare) return null;
    // Other files may compare the words of an exported name, or change what holds them.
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

  private item(binding: Binding, id: Node, fn: Node, call: Node, frame: Frame): Value | null {
    if (reachesList(frame.tree, fn)) return null;
    const first = (fn.params as Node[])[0];
    let key: string | null = null;
    if (first.type === 'ObjectPattern') {
      const property = (first.properties as Node[]).find((one) => one.type === 'ObjectProperty' && one.value === binding.id);
      key = property ? keyName(property) : null;
      // Taken with a default, from deeper in the item, or as the rest: not one property as written.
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
        // A property of a string or of a list, such as its length: not copy written out.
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
      // Written twice, only the later one counts: a mistake in the code, for a person to look at.
      if (match) return null;
      match = property;
    }
    return match ? this.evaluate(match.value as Node, frame) : MISSING;
  }

  /** What an element wrote for one prop of the component it renders. */
  private attribute(element: Node, name: string, frame: Frame): Value | null {
    // What is between the tags is given as well, and is not looked at here.
    if (name === 'children') return null;
    let match: Node | null = null;
    for (const attribute of (element.openingElement as Node).attributes as Node[]) {
      // A spread may bring the prop, or replace it.
      if (attribute.type !== 'JSXAttribute') return null;
      const key = attribute.name as Node;
      if (key.type !== 'JSXIdentifier' || key.name !== name) continue;
      if (match) return null;
      match = attribute;
    }
    // `defaultProps`, set in any file, may give it a value.
    if (!match) return null;
    const value = match.value as Node | null;
    // Written with no value, the prop is `true`, which shows nothing.
    if (!value) return NONE;
    if (value.type === 'StringLiteral') return { kind: 'text', node: value, tree: frame.tree };
    // An element as the value, or `{}` with nothing in it: not words.
    if (value.type !== 'JSXExpressionContainer' || (value.expression as Node).type === 'JSXEmptyExpression') return null;
    const given = this.evaluate(value.expression as Node, frame);
    // `defaultProps` replace `undefined` as well: the page may be showing their words.
    return given && mayBeMissing(given) ? null : given;
  }

  // ---- A prop, and the element that rendered the component ----

  /** A prop of the component that holds the code: what the element that rendered it wrote. */
  private prop(binding: Binding, id: Node, fn: Node, frame: Frame): Value | null {
    const tree = frame.tree;
    // A function that takes more than props is called by code as well.
    if ((fn.params as Node[]).length !== 1 || rendersItself(tree, fn) || reassigned(tree, fn)) return null;
    // Through `arguments` the words could be compared or handed on unseen.
    if (readsArguments(tree, fn)) return null;
    const first = (fn.params as Node[])[0];
    if (first.type === 'ObjectPattern') {
      const properties = first.properties as Node[];
      // Its children, or whatever is left, may hold another element of the same component.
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
   * The props of the element that rendered this component: the first in the chain outside it.
   * Another of the same component inside this one would read just like it on the page; `rendersOwn` rules that out.
   */
  private instance(fn: Node, frame: Frame): Value | null {
    const here = this.element(frame.at);
    // Not written inside the component: the chain is not the one this code rendered.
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
      // Anything but an element of this component, handed to React alone, may have rendered it with other props.
      if (componentOf(this.files, found.tree, nameOf(found.node))?.fn !== fn || handedOn(this.files, found.tree, found.node)) return null;
      const props: Value = { kind: 'props', element: found.node, frame: { tree: found.tree, at } };
      return this.rendersOwn(fn, frame, here.node) ? props : null;
    }
    // The chain ends inside the component: nothing names the element that rendered it.
    return null;
  }

  /** Whether a component puts nothing around `here` but elements written in it, each sure of a stamp, and values that are no elements. */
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
        // Any `.map` is taken for a list's: an object of the project's own whose `map` makes other elements is not looked for.
        const callback = (inner.arguments as Node[])[0];
        if (!isMapCall(inner) || !callback || !FUNCTIONS.has(callback.type)) return false;
        return returnsOf(callback).every((one) => this.ownContent(one, frame));
      }
      default:
        return leavesOf(this.evaluate(inner, frame)) !== null;
    }
  }
}
