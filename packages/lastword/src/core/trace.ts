import { posix } from 'node:path';
import type { SourceRange } from '../shared/protocol.js';
import { NON_COPY_ATTRIBUTES } from './analyze.js';
import { type Node, isNode } from './ast.js';
import { parseStamp, stampableName } from './stamp.js';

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
 */

/** A parsed file, with what tracing needs to know about its nodes. */
export interface Tree {
  file: string;
  program: Node;
  /** Each node's parent, and the key of the parent it sits under. */
  up: Map<Node, { parent: Node; key: string }>;
  /** JSX elements by the `line:column` of their opening `<`, as stamps name them. */
  elements: Map<string, Node>;
  /** Identifiers that use a name in code that runs: not where a name is declared, not in a type. */
  uses: Map<string, Node[]>;
  scopes: Map<Node, Map<string, Binding[]>>;
  /** Names a type is made from (`typeof name`): what they hold is a type that other code is checked against. */
  types: Set<string>;
  /**
   * Whether the file uses React's fragment as a value (`as={Fragment}`, `const Tag = bare ? Fragment : 'div'`):
   * a component element of it may then be left without a stamp (see `core/stamp.ts`).
   */
  fragment: boolean;
  /** Whether the file has a namespace or a module block, whose names this does not keep apart from the file's own. */
  namespaces: boolean;
  /** Whether the file may read the props of an element it is handed: it names `Children`, `cloneElement` or `.props`. */
  readsElements: boolean;
}

/** How a module name maps to folders of the project: `paths` from its tsconfig.json or jsconfig.json. */
export interface Alias {
  /** Such as `@/*`. */
  pattern: string;
  /** Paths from the project's root, such as `src/*`. */
  targets: string[];
}

export interface Files {
  /** The parsed code of a file of the project, or null when it is no such file or does not parse. */
  tree(file: string): Tree | null;
  /** Whether the project has a source file at this path from its root. */
  has(file: string): boolean;
  aliases(): Alias[];
}

interface Binding {
  id: Node;
  kind: 'const' | 'let' | 'var' | 'param' | 'function' | 'import' | 'other';
  declarator?: Node;
  declaration?: Node;
  fn?: Node;
  specifier?: Node;
}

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
  | { kind: 'none' }
  | { kind: 'some'; options: Value[] };
type Text = Extract<Value, { kind: 'text' }>;

/** Where code is read: in a file, while the element at this place of the chain was rendered. */
interface Frame {
  tree: Tree;
  at: number;
}

interface Located {
  tree: Tree;
  node: Node;
}

const NONE: Value = { kind: 'none' };
/** Enough for a long list; a loop in the code ends here too. */
const MAX_STEPS = 10_000;
/** Names that lead to names that lead to names: far deeper than copy is kept. */
const MAX_DEPTH = 100;
/** Properties of a list's items that name or point at something rather than say it. */
const NON_COPY_KEYS = /^(id|key|slug|href|src|url|className|class|style)$/;
const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression', 'ObjectMethod', 'ClassMethod', 'ClassPrivateMethod']);
const SCOPES = new Set([...FUNCTIONS, 'Program', 'BlockStatement', 'StaticBlock', 'SwitchStatement', 'ForStatement', 'ForInStatement', 'ForOfStatement', 'CatchClause', 'ClassExpression']);
const TYPE_KEYS = new Set(['typeAnnotation', 'typeParameters', 'typeArguments', 'returnType', 'superTypeParameters', 'implements']);
const TYPE_NODES = new Set(['TSTypeAliasDeclaration', 'TSInterfaceDeclaration', 'TSDeclareFunction', 'TSDeclareMethod']);
const SKIPPED_KEYS = new Set(['loc', 'extra', 'leadingComments', 'trailingComments', 'innerComments']);
const EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js', '.mts', '.mjs', '.cts', '.cjs'];
const WRAPPERS = new Set(['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'TSTypeAssertion', 'ParenthesizedExpression']);
/** Expressions whose value is a number, a string or a boolean, whatever they are made of. */
const PRIMITIVES = new Set(['NumericLiteral', 'BigIntLiteral', 'BinaryExpression', 'UnaryExpression', 'UpdateExpression']);
/** Attributes of an element of the page whose words are read by a person, or to them. Others name, point at or hold something. */
const COPY_ATTRIBUTES = /^(title|alt|placeholder|label|summary|abbr|content|aria-(label|description|roledescription|valuetext|placeholder))$/;

const normalize = (text: string): string => text.replace(/\s+/g, ' ').trim();
const within = (node: Node, outer: Node): boolean => node.start >= outer.start && node.end <= outer.end;
const isHost = (name: Node): boolean => name.type === 'JSXIdentifier' && /^[a-z]/.test(name.name as string);
/** Whether a JSX element is one of the page's own, such as `p`, rather than a component. */
const hostElement = (element: Node): boolean => isHost((element.openingElement as Node).name as Node);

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
  if (!shown || !hostElement(shown.node)) return null;
  const frame: Frame = { tree: shown.tree, at: 0 };
  const leaves: Text[] = [];
  // Every text node the element holds comes from one of its children; each must be accounted for.
  for (const child of shown.node.children as Node[]) {
    if (child.type === 'JSXText') continue;
    if (child.type === 'JSXElement' && hostElement(child)) continue;
    // A component or a fragment may put text straight into the element.
    if (child.type !== 'JSXExpressionContainer') return null;
    const expression = child.expression as Node;
    if (expression.type === 'JSXEmptyExpression') continue;
    const found = tracer.rendered(expression, frame);
    if (!found) return null;
    for (const leaf of found) if (leaf.kind === 'text') leaves.push(leaf);
  }
  const matches = [...new Set(leaves.filter((leaf) => normalize(fixed(leaf.node) ?? '') === wanted).map((leaf) => leaf.node))];
  if (matches.length !== 1) return null;
  const chosen = leaves.filter((one) => one.node === matches[0]);
  const leaf = chosen[0];
  if (!isCopy(leaf.tree, leaf.node)) return null;
  // The words may reach the element along more than one way; each way's uses are followed ones.
  const vias = chosen.flatMap((one) => one.via ?? []);
  const followed = new Set(vias.map((via) => via.use));
  return vias.some((via) => usedOtherwise(via, followed)) ? null : rangeOf(leaf.node, leaf.tree.file);
}

class Tracer {
  private steps = 0;
  private depth = 0;
  private readonly located = new Map<number, Located | null>();
  /** Whether a component renders only what is its own, by its file, its place and the frame it is read in. */
  private readonly own = new Map<string, boolean>();
  /** How many components' output is being checked (`rendersOwn`): a value then only has to be known not to be an element. */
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
      const tree = stamp ? this.files.tree(stamp.file) : null;
      const node = stamp && tree && !tree.namespaces ? tree.elements.get(`${stamp.line}:${stamp.column}`) : undefined;
      this.located.set(at, tree && node ? { tree, node } : null);
    }
    return this.located.get(at)!;
  }

  /** The text nodes an expression between an element's tags can put in that element, or null when that is not known. */
  rendered(node: Node, frame: Frame): Value[] | null {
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
    switch (node.type) {
      case 'StringLiteral':
        return { kind: 'text', node, tree: frame.tree };
      case 'TemplateLiteral':
        if (fixed(node) !== null) return { kind: 'text', node, tree: frame.tree };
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
      case 'TSAsExpression':
      case 'TSSatisfiesExpression':
      case 'TSNonNullExpression':
      case 'TSTypeAssertion':
      case 'ParenthesizedExpression':
        return this.evaluate(node.expression as Node, frame);
      case 'Identifier':
        return this.read(node, frame);
      case 'MemberExpression':
      case 'OptionalMemberExpression': {
        const name = memberName(node);
        const object = name === null ? null : this.evaluate(node.object as Node, frame);
        return object && this.member(object, name!);
      }
      case 'ConditionalExpression':
        return some([this.evaluate(node.consequent as Node, frame), this.evaluate(node.alternate as Node, frame)]);
      case 'LogicalExpression':
        return some([this.evaluate(node.left as Node, frame), this.evaluate(node.right as Node, frame)]);
      default:
        // While a component's output is checked: what can only be a number or a string holds no element.
        return this.checking && PRIMITIVES.has(node.type) ? NONE : null;
    }
  }

  private member(value: Value, name: string): Value | null {
    switch (value.kind) {
      case 'some':
        return some(value.options.map((option) => this.member(option, name)));
      case 'object':
        return deeper(this.property(value.node, name, value.frame), value.via, name);
      case 'props':
        return deeper(this.attribute(value.element, name, value.frame), value.via, name);
      default:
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
      if (key === null || key === '__proto__') return null;
      if (key !== name) continue;
      if (match) return null;
      match = property;
    }
    return match ? this.evaluate(match.value as Node, frame) : NONE;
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
      if (match) return null;
      match = attribute;
    }
    // Not written is not nothing: `defaultProps`, set in any file that imports the component, may give it a value.
    if (!match) return null;
    const value = match.value as Node | null;
    if (!value) return NONE;
    if (value.type === 'StringLiteral') return { kind: 'text', node: value, tree: frame.tree };
    if (value.type !== 'JSXExpressionContainer' || (value.expression as Node).type === 'JSXEmptyExpression') return null;
    return this.evaluate(value.expression as Node, frame);
  }

  /** The value of a name, from where it is declared. */
  private read(id: Node, frame: Frame): Value | null {
    const binding = bindingOf(frame.tree, id.name as string, id);
    const value = binding?.kind === 'const' ? this.constant(binding, id, frame) : binding?.kind === 'param' ? this.parameter(binding, id, frame) : null;
    return value && through(value, [{ tree: frame.tree, binding: binding!, use: id, path: [] }]);
  }

  private constant(binding: Binding, id: Node, frame: Frame): Value | null {
    const declarator = binding.declarator!;
    const declaration = binding.declaration!;
    if (declarator.id !== binding.id || !declarator.init || declaration.declare) return null;
    // Another module could change what is exported, and nothing here would show it.
    if (frame.tree.up.get(declaration)?.parent.type === 'ExportNamedDeclaration') return null;
    const value = this.evaluate(declarator.init as Node, frame);
    return value && unchanged(frame.tree, binding, id, value) ? value : null;
  }

  private parameter(binding: Binding, id: Node, frame: Frame): Value | null {
    const fn = binding.fn!;
    const first = (fn.params as Node[])[0];
    if (!first || !within(binding.id, first)) return null;
    const link = frame.tree.up.get(fn);
    if (link?.key === 'arguments' && isMapCall(link.parent) && (link.parent.arguments as Node[])[0] === fn) {
      // The callback is handed the list itself as well: through it any item can be changed.
      const params = fn.params as Node[];
      if (params.length > 2 || params.some((param) => param.type === 'RestElement')) return null;
      if ((frame.tree.uses.get('arguments') ?? []).some((use) => within(use, fn))) return null;
      return this.item(binding, id, fn, link.parent, frame);
    }
    if (componentName(frame.tree, fn) !== undefined) return this.prop(binding, id, fn, frame);
    return null;
  }

  /** The parameter of a `list.map(…)` callback: one of the list's items, or one property of it. */
  private item(binding: Binding, id: Node, fn: Node, call: Node, frame: Frame): Value | null {
    const first = (fn.params as Node[])[0];
    let key: string | null = null;
    if (first.type === 'ObjectPattern') {
      const property = (first.properties as Node[]).find((one) => one.type === 'ObjectProperty' && one.value === binding.id);
      key = property ? keyName(property) : null;
      if (key === null) return null;
    } else if (first !== binding.id) {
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
    if (list?.kind !== 'array') return null;
    const all: Value[] = [];
    for (const element of list.node.elements as (Node | null)[]) {
      if (!element || element.type === 'SpreadElement') return null;
      const value = deeper(this.evaluate(element, list.frame), list.via, '*');
      if (!value) return null;
      all.push(value);
    }
    return all;
  }

  /** A prop of the component that holds the code: what the element that rendered it wrote. */
  private prop(binding: Binding, id: Node, fn: Node, frame: Frame): Value | null {
    const tree = frame.tree;
    if ((fn.params as Node[]).length !== 1 || rendersItself(tree, fn)) return null;
    if (reassigned(tree, fn)) return null;
    const first = (fn.params as Node[])[0];
    if (first.type === 'ObjectPattern') {
      const properties = first.properties as Node[];
      // A component that takes its children, or whatever is left, may render another of itself from them.
      if (properties.some((one) => one.type !== 'ObjectProperty' || keyName(one) === null || keyName(one) === 'children')) return null;
      const property = properties.find((one) => one.value === binding.id);
      const props = property ? this.instance(fn, frame) : null;
      const value = props && this.member(props, keyName(property!)!);
      return value && unchanged(tree, binding, id, value) ? value : null;
    }
    if (first === binding.id) {
      for (const use of usesOf(tree, binding)) {
        if (!harmlessRead(tree, use)) return null;
        const name = memberName(tree.up.get(use)!.parent);
        if (name === null || name === 'children') return null;
      }
      return this.instance(fn, frame);
    }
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
    if (!here || here.tree !== frame.tree || !within(here.node, fn)) return null;
    let inner = here.node;
    for (let at = frame.at + 1; at < this.stamps.length; at++) {
      const found = this.element(at);
      if (!found) return null;
      if (found.tree === frame.tree && within(found.node, fn)) {
        // A component inside this one may render another of this one.
        if (!hostElement(found.node) || !within(inner, found.node)) return null;
        inner = found.node;
        continue;
      }
      if (!this.renders(found, fn, frame.tree) || handedOn(this.files, found.tree, found.node)) return null;
      const props: Value = { kind: 'props', element: found.node, frame: { tree: found.tree, at } };
      return this.rendersOwn(fn, frame, here.node) ? props : null;
    }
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
    let fine = true;
    const visit = (node: Node): void => {
      if (!fine) return;
      if (node.type === 'JSXSpreadChild' || isChildrenAttribute(tree, node)) {
        if (aroundHere(tree, node, fn, here)) fine = false;
      } else if (node.type === 'JSXExpressionContainer' && tree.up.get(node)?.key === 'children') {
        if (aroundHere(tree, node, fn, here) && !this.ownContent(node.expression as Node, frame)) fine = false;
      }
      for (const key in node) {
        if (SKIPPED_KEYS.has(key)) continue;
        const value = node[key];
        if (Array.isArray(value)) for (const item of value) isNode(item) && visit(item);
        else if (isNode(value)) visit(value);
      }
    };
    visit(fn.body as Node);
    return fine;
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
        const callback = (inner.arguments as Node[])[0];
        if (!isMapCall(inner) || !callback || !FUNCTIONS.has(callback.type)) return false;
        return returnsOf(callback).every((one) => this.ownContent(one, frame));
      }
      default:
        return leavesOf(this.evaluate(inner, frame)) !== null;
    }
  }

  /** Whether an element renders this component: by its name, declared beside it or imported from its file. */
  private renders(found: Located, fn: Node, tree: Tree): boolean {
    const name = (found.node.openingElement as Node).name as Node;
    if (name.type !== 'JSXIdentifier' || isHost(name)) return false;
    const binding = bindingOf(found.tree, name.name as string, name);
    if (!binding) return false;
    if (found.tree === tree && declares(binding, fn)) return true;
    if (binding.kind !== 'import') return false;
    const declaration = binding.declaration!;
    const specifier = binding.specifier!;
    if (declaration.importKind === 'type' || specifier.importKind === 'type') return false;
    const exported =
      specifier.type === 'ImportDefaultSpecifier' ? 'default' : specifier.type === 'ImportSpecifier' ? moduleName(specifier.imported as Node) : null;
    if (exported === null) return false;
    const from = resolveModule(this.files, found.tree.file, (declaration.source as Node).value as string);
    return from === tree.file && exportsAs(tree, fn, exported);
  }
}

// ---- Values ----

function some(options: (Value | null)[]): Value | null {
  return options.every((option) => option !== null) ? { kind: 'some', options: options as Value[] } : null;
}

/** The value, read through these names as well. */
function through(value: Value, vias: Via[]): Value {
  if (value.kind === 'none') return value;
  if (value.kind === 'some') return { kind: 'some', options: value.options.map((option) => through(option, vias)) };
  return { ...value, via: [...(value.via ?? []), ...vias] } as Value;
}

/** What is read from a value under a name (`*` for an item of a list), for each name the value was read through. */
function deeper(value: Value | null, vias: Via[] | undefined, name: string): Value | null {
  if (!value || !vias?.length) return value;
  return through(value, vias.map((via) => ({ ...via, path: [...via.path, name] })));
}

// ---- What else the code does with the words ----

/**
 * Whether the code does more with the words, through a name they were read by, than the followed
 * uses do: compares them, hands them, or what holds them, to a function or a component, builds
 * something from them, exports them, or makes a type of them. Such words are more than copy.
 */
function usedOtherwise(via: Via, followed: Set<Node>): boolean {
  const { tree, binding, path } = via;
  if (tree.types.has(binding.id.name as string)) return true;
  return usesOf(tree, binding).some((use) => !followed.has(use) && !onlyShows(tree, use, path));
}

/** Whether a use of a name reads something else than the words at the end of the path, or only shows them. */
function onlyShows(tree: Tree, use: Node, path: string[]): boolean {
  let node = use;
  for (const step of path) {
    node = outside(tree, node);
    const link = tree.up.get(node);
    // Handed on whole: what is done with it there is not known.
    if (!link || link.key !== 'object' || !isMember(link.parent)) return false;
    const name = readName(link.parent);
    if (name !== null && (step === '*' ? !/^\d+$/.test(name) : name !== step)) return true;
    node = link.parent;
  }
  return shows(tree, node);
}

/** The node that holds an expression, past parentheses and types. */
function outside(tree: Tree, node: Node): Node {
  let inner = node;
  for (let link = tree.up.get(inner); link && WRAPPERS.has(link.parent.type); link = tree.up.get(inner)) inner = link.parent;
  return inner;
}

/** The property a member expression reads, or null when the code does not say which. */
function readName(member: Node): string | null {
  const property = member.property as Node;
  if (member.computed && property.type === 'NumericLiteral') return String(property.value);
  return memberName(member);
}

/** Whether the words an expression stands for are only shown, or only tested for being there. */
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
  // The text of an option or a text area is a value the page sends.
  if (link.parent.type === 'JSXElement') return hostElement(link.parent) && !/^(option|textarea|script|style)$/.test(tagOf(link.parent));
  if (link.parent.type !== 'JSXAttribute') return false;
  const name = (link.parent.name as Node).type === 'JSXIdentifier' ? String((link.parent.name as Node).name) : '';
  // A key tells React which item is which.
  if (name === 'key') return true;
  const element = tree.up.get(tree.up.get(link.parent)?.parent ?? link.parent)?.parent;
  return element?.type === 'JSXElement' && hostElement(element) && COPY_ATTRIBUTES.test(name);
}

const tagOf = (element: Node): string => String(((element.openingElement as Node).name as Node).name);

// ---- What a component renders ----

/** What a function returns: its expression body, or the value of each `return` of its own. */
function returnsOf(fn: Node): Node[] {
  const body = fn.body as Node;
  if (body.type !== 'BlockStatement') return [body];
  const found: Node[] = [];
  const visit = (node: Node): void => {
    if (FUNCTIONS.has(node.type) || node.type === 'ClassDeclaration' || node.type === 'ClassExpression') return;
    if (node.type === 'ReturnStatement' && node.argument) found.push(node.argument as Node);
    for (const key in node) {
      if (SKIPPED_KEYS.has(key)) continue;
      const value = node[key];
      if (Array.isArray(value)) for (const item of value) isNode(item) && visit(item);
      else if (isNode(value)) visit(value);
    }
  };
  visit(body);
  return found;
}

/**
 * Whether a component has an element of another component that may render without a stamp: one the
 * page never names (a provider, `Suspense`), or any, in a file that hands React's fragment to one.
 * A fragment itself renders only what is written between its tags.
 */
function mayGoUnstamped(tree: Tree, fn: Node): boolean {
  let found = false;
  const visit = (node: Node): void => {
    if (found) return;
    if (node.type === 'JSXElement' && !hostElement(node)) {
      const name = (node.openingElement as Node).name as Node;
      const fragment = (name.type === 'JSXIdentifier' ? name.name : name.type === 'JSXMemberExpression' ? (name.property as Node).name : null) === 'Fragment';
      if (!fragment && !stamped(tree, node)) found = true;
    }
    for (const key in node) {
      if (SKIPPED_KEYS.has(key)) continue;
      const value = node[key];
      if (Array.isArray(value)) for (const item of value) isNode(item) && visit(item);
      else if (isNode(value)) visit(value);
    }
  };
  visit(fn.body as Node);
  return found;
}

/** Whether an element is React's fragment, which renders what is between its tags and nothing else. */
function fragmentElement(element: Node): boolean {
  const name = (element.openingElement as Node).name as Node;
  return (name.type === 'JSXIdentifier' ? name.name : name.type === 'JSXMemberExpression' ? (name.property as Node).name : null) === 'Fragment';
}

/**
 * Whether code other than React may read an element's props. A component it is written in, between
 * its tags or in an attribute, may read them (`Children.map`) and compare them, or render a copy with
 * others (`cloneElement`) that carries the same stamp, unless its code is seen to do nothing with
 * them but render them. An element kept in a name or handed to a function may be read wherever it goes.
 * Written straight into what a component returns, among elements of the page, fragments, conditions and
 * the callbacks of `list.map(…)`, it is read by React alone.
 */
function handedOn(files: Files, tree: Tree, element: Node): boolean {
  for (let node = element; ; ) {
    const link = tree.up.get(node);
    if (!link) return true;
    const { parent, key } = link;
    if (parent.type === 'JSXElement') {
      if (key !== 'children') return true;
      if (!hostElement(parent) && !fragmentElement(parent) && !onlyRenders(files, tree, parent, 'children')) return true;
    } else if (parent.type === 'JSXAttribute') {
      // An element handed to another in an attribute: `node` is the attribute's value.
      const holder = tree.up.get(tree.up.get(parent)?.parent ?? parent)?.parent;
      const name = (parent.name as Node).type === 'JSXIdentifier' ? String((parent.name as Node).name) : '';
      if (!holder || holder.type !== 'JSXElement' || hostElement(holder) || !name || !onlyRenders(files, tree, holder, name)) return true;
      node = holder;
      continue;
    } else if (parent.type === 'ConditionalExpression') {
      if (key === 'test') return true;
    } else if (parent.type === 'ArrowFunctionExpression' || parent.type === 'ReturnStatement') {
      if (parent.type === 'ArrowFunctionExpression' && key !== 'body') return true;
      let fn: Node | undefined = parent;
      while (fn && !FUNCTIONS.has(fn.type)) fn = tree.up.get(fn)?.parent;
      const call = fn && tree.up.get(fn);
      if (!fn || !call) return true;
      // A callback of `map` returns into its list.
      if (call.key === 'arguments' && isMapCall(call.parent) && (call.parent.arguments as Node[])[0] === fn) {
        node = call.parent;
        continue;
      }
      // What a component returns is rendered by React; a function that is called returns it to its caller.
      return !rendersOnly(tree, fn);
    } else if (!['JSXFragment', 'JSXExpressionContainer', 'LogicalExpression', ...WRAPPERS].includes(parent.type)) {
      return true;
    }
    node = parent;
  }
}

/**
 * Whether a component that is handed an element in a prop can be seen to do nothing with it but render
 * it: its code is in the project, its file reads no element's props (`Children`, `cloneElement`, `.props`),
 * and wherever it uses that prop, it puts it straight between the tags of an element of the page or a fragment.
 */
function onlyRenders(files: Files, tree: Tree, holder: Node, prop: string): boolean {
  const found = componentOf(files, tree, (holder.openingElement as Node).name as Node);
  if (!found || found.tree.readsElements || found.tree.namespaces || reassigned(found.tree, found.fn)) return false;
  const { tree: home, fn } = found;
  if ((home.uses.get('arguments') ?? []).some((use) => within(use, fn))) return false;
  const params = fn.params as Node[];
  if (params.length === 0) return true;
  if (params.length !== 1) return false;
  const first = params[0];
  let uses: Node[];
  if (first.type === 'ObjectPattern') {
    const properties = first.properties as Node[];
    if (properties.some((one) => one.type !== 'ObjectProperty' || keyName(one) === null)) return false;
    const property = properties.find((one) => keyName(one) === prop);
    if (!property) return true;
    if ((property.value as Node).type !== 'Identifier') return false;
    const binding = bindingOf(home, (property.value as Node).name as string, property.value as Node);
    if (!binding) return false;
    uses = usesOf(home, binding);
  } else if (first.type === 'Identifier') {
    const binding = bindingOf(home, first.name as string, first);
    if (!binding) return false;
    uses = [];
    for (const use of usesOf(home, binding)) {
      const link = home.up.get(use);
      if (!link || link.key !== 'object' || !isMember(link.parent) || readName(link.parent) === null) return false;
      if (readName(link.parent) === prop) uses.push(link.parent);
    }
  } else {
    return false;
  }
  return uses.every((use) => rendersStraight(home, use));
}

/** Whether an expression is put straight between the tags of an element of the page or a fragment, or only tested. */
function rendersStraight(tree: Tree, start: Node): boolean {
  for (let node = outside(tree, start); ; node = outside(tree, node)) {
    const link = tree.up.get(node);
    if (!link) return false;
    const { parent, key } = link;
    if (parent.type === 'ConditionalExpression' || parent.type === 'IfStatement') {
      if (key === 'test') return true;
      if (parent.type === 'IfStatement') return false;
    } else if (parent.type === 'UnaryExpression') {
      return parent.operator === '!';
    } else if (parent.type === 'JSXExpressionContainer') {
      const holder = tree.up.get(parent);
      if (holder?.key !== 'children') return false;
      return holder.parent.type === 'JSXFragment' || hostElement(holder.parent) || fragmentElement(holder.parent);
    } else if (parent.type !== 'LogicalExpression') {
      return false;
    }
    node = parent;
  }
}

/** The function of a component an element names: declared in its file, or exported by the one project file it imports it from. */
function componentOf(files: Files, tree: Tree, name: Node): { tree: Tree; fn: Node } | null {
  if (name.type !== 'JSXIdentifier' || isHost(name)) return null;
  const binding = bindingOf(tree, name.name as string, name);
  if (binding?.kind === 'function') return { tree, fn: binding.fn! };
  if (binding?.kind === 'const') {
    const init = binding.declarator?.init as Node | undefined;
    return init && binding.declarator!.id === binding.id && FUNCTIONS.has(init.type) ? { tree, fn: init } : null;
  }
  if (binding?.kind !== 'import') return null;
  const specifier = binding.specifier!;
  if (binding.declaration!.importKind === 'type' || specifier.importKind === 'type') return null;
  const exported = specifier.type === 'ImportDefaultSpecifier' ? 'default' : specifier.type === 'ImportSpecifier' ? moduleName(specifier.imported as Node) : null;
  const file = exported === null ? null : resolveModule(files, tree.file, (binding.declaration!.source as Node).value as string);
  const home = file ? files.tree(file) : null;
  if (!home || exported === null) return null;
  const found: Node[] = [];
  const consider = (fn: Node): void => {
    if (exportsAs(home, fn, exported)) found.push(fn);
  };
  for (const statement of home.program.body as Node[]) {
    const declaration = /^Export(Named|Default)Declaration$/.test(statement.type) && isNode(statement.declaration) ? statement.declaration : statement;
    if (FUNCTIONS.has(declaration.type)) consider(declaration);
    if (declaration.type === 'VariableDeclaration') {
      for (const declarator of declaration.declarations as Node[]) if (declarator.init && FUNCTIONS.has((declarator.init as Node).type)) consider(declarator.init as Node);
    }
  }
  return found.length === 1 ? { tree: home, fn: found[0] } : null;
}

/** Whether a function is a component the file only names in its elements, or exports: nothing in the file calls it or hands it on. */
function rendersOnly(tree: Tree, fn: Node): boolean {
  const link = tree.up.get(fn)!;
  if (link.parent.type === 'ExportDefaultDeclaration') return true;
  const id = fn.type === 'FunctionDeclaration' ? (fn.id as Node | null) : link.parent.type === 'VariableDeclarator' && link.key === 'init' ? (link.parent.id as Node) : null;
  const binding = id?.type === 'Identifier' ? bindingOf(tree, id.name as string, id) : null;
  if (!binding || !declares(binding, fn)) return false;
  return usesOf(tree, binding).every((use) => /^Export(Specifier|DefaultDeclaration)$/.test(tree.up.get(use)?.parent.type ?? ''));
}

/** Whether an element is certain to carry a stamp: one the page names, in a file that hands no component React's fragment. */
function stamped(tree: Tree, element: Node): boolean {
  return stampableName((element.openingElement as Node).name as Node) !== null && (hostElement(element) || !tree.fragment);
}

/** Whether a node is the `children` attribute of an element of the page, which React renders between its tags. */
function isChildrenAttribute(tree: Tree, node: Node): boolean {
  if (node.type !== 'JSXAttribute' || (node.name as Node).name !== 'children') return false;
  const element = tree.up.get(tree.up.get(node)?.parent ?? node)?.parent;
  return element?.type === 'JSXElement' && hostElement(element);
}

/**
 * Whether what a component puts at this place would show on the page below `here` with no stamp
 * between: the nearest element around it that the page names is `here` or one around it, or
 * there is none in the component. An element of another component is named, and so is any other
 * element of the page, which would have to be written around the one before it in the chain.
 */
function aroundHere(tree: Tree, node: Node, fn: Node, here: Node): boolean {
  for (let link = tree.up.get(node); link && link.parent !== fn; link = tree.up.get(link.parent)) {
    const element = link.parent;
    if (element.type !== 'JSXElement' || stampableName((element.openingElement as Node).name as Node) === null) continue;
    return hostElement(element) && within(here, element);
  }
  return true;
}

function both(a: Value[] | null, b: Value[] | null): Value[] | null {
  return a && b ? [...a, ...b] : null;
}

/** The strings a value can put on the page as text, or null when it could put something else there. */
function leavesOf(value: Value | null): Value[] | null {
  if (!value) return null;
  if (value.kind === 'text') return [value];
  if (value.kind === 'none') return [];
  if (value.kind !== 'some') return null;
  const all: Value[] = [];
  for (const option of value.options) {
    const found = leavesOf(option);
    if (!found) return null;
    all.push(...found);
  }
  return all;
}

function unwrap(node: Node): Node {
  let inner = node;
  while (/^(TSAsExpression|TSSatisfiesExpression|TSNonNullExpression|TSTypeAssertion|ParenthesizedExpression)$/.test(inner.type)) {
    inner = inner.expression as Node;
  }
  return inner;
}

/** The text of a string, or of a template with nothing put into it; null for anything else. */
function fixed(node: Node): string | null {
  if (node.type === 'StringLiteral') return node.value as string;
  if (node.type !== 'TemplateLiteral' || (node.quasis as Node[]).length !== 1) return null;
  return ((node.quasis as Node[])[0].value as { cooked?: string | null }).cooked ?? null;
}

/** A string that says something, rather than one that names a class, a link or a key. */
function isCopy(tree: Tree, node: Node): boolean {
  const link = tree.up.get(node);
  if (link?.parent.type === 'JSXAttribute') return !NON_COPY_ATTRIBUTES.test(String((link.parent.name as Node).name));
  if (link?.parent.type === 'ObjectProperty' && link.key === 'value') return !NON_COPY_KEYS.test(keyName(link.parent) ?? '');
  return true;
}

function rangeOf(node: Node, file: string): SourceRange {
  return {
    file,
    start: node.start,
    end: node.end,
    line: node.loc.start.line,
    column: node.loc.start.column + 1,
    endLine: node.loc.end.line,
    endColumn: node.loc.end.column + 1,
  };
}

function memberName(node: Node): string | null {
  if (node.type !== 'MemberExpression' && node.type !== 'OptionalMemberExpression') return null;
  const property = node.property as Node;
  if (!node.computed) return property.type === 'Identifier' ? (property.name as string) : null;
  return property.type === 'StringLiteral' ? (property.value as string) : null;
}

function keyName(property: Node): string | null {
  const key = property.key as Node;
  if (property.computed) return null;
  if (key.type === 'Identifier') return key.name as string;
  if (key.type === 'StringLiteral') return key.value as string;
  if (key.type === 'NumericLiteral') return String(key.value);
  return null;
}

function moduleName(node: Node): string | null {
  if (node.type === 'Identifier') return node.name as string;
  if (node.type === 'StringLiteral') return node.value as string;
  return null;
}

function isMapCall(node: Node): boolean {
  if (node.type !== 'CallExpression' && node.type !== 'OptionalCallExpression') return false;
  return memberName(node.callee as Node) === 'map';
}

// ---- Names and where they are declared ----

/** Parses nothing: indexes a parsed file for tracing. */
export function treeOf(program: Node, file: string): Tree {
  const tree: Tree = {
    file,
    program,
    up: new Map(),
    elements: new Map(),
    uses: new Map(),
    scopes: new Map(),
    types: new Set(),
    fragment: false,
    namespaces: false,
    readsElements: false,
  };
  const declared = new Set<Node>();
  const step = (node: Node, parent: Node | null, key: string, inType: boolean): void => {
    if (parent) tree.up.set(node, { parent, key });
    const typeOnly = inType || TYPE_NODES.has(node.type);
    for (const id of declaredBy(node)) declared.add(id);
    if (node.type === 'TSTypeQuery') {
      let name = node.exprName as Node;
      while (name.type === 'TSQualifiedName') name = name.left as Node;
      if (name.type === 'Identifier') tree.types.add(name.name as string);
    } else if (node.type === 'TSModuleBlock') {
      tree.namespaces = true;
    } else if (node.type === 'Identifier' && node.name === 'Fragment' && parent?.type !== 'ImportSpecifier') {
      tree.fragment = true;
    } else if (node.type === 'Identifier' && (node.name === 'Children' || node.name === 'cloneElement' || (node.name === 'props' && key === 'property'))) {
      tree.readsElements = true;
    }
    if (node.type === 'JSXElement') {
      const { line, column } = (node.openingElement as Node).loc.start;
      tree.elements.set(`${line}:${column + 1}`, node);
    } else if (node.type === 'Identifier' && !typeOnly && !declared.has(node) && parent && usesName(parent, key)) {
      const list = tree.uses.get(node.name as string) ?? [];
      list.push(node);
      tree.uses.set(node.name as string, list);
    }
    for (const childKey in node) {
      if (SKIPPED_KEYS.has(childKey)) continue;
      const value = node[childKey];
      const childType = typeOnly || TYPE_KEYS.has(childKey);
      if (Array.isArray(value)) {
        for (const item of value) if (isNode(item)) step(item, node, childKey, childType);
      } else if (isNode(value)) {
        step(value, node, childKey, childType);
      }
    }
  };
  step(program, null, '', false);
  return tree;
}

/** The identifiers a node declares. */
function declaredBy(node: Node): Node[] {
  switch (node.type) {
    case 'VariableDeclarator':
      return patternIds(node.id as Node);
    case 'CatchClause':
      return node.param ? patternIds(node.param as Node) : [];
    case 'ImportSpecifier':
    case 'ImportDefaultSpecifier':
    case 'ImportNamespaceSpecifier':
      return [node.local as Node];
    case 'ClassDeclaration':
    case 'ClassExpression':
    case 'TSEnumDeclaration':
    case 'TSModuleDeclaration':
    case 'TSImportEqualsDeclaration':
      return node.id && (node.id as Node).type === 'Identifier' ? [node.id as Node] : [];
    default:
      if (!FUNCTIONS.has(node.type)) return [];
      return [...(node.id ? [node.id as Node] : []), ...(node.params as Node[]).flatMap(patternIds)];
  }
}

function patternIds(pattern: Node): Node[] {
  switch (pattern.type) {
    case 'Identifier':
      return [pattern];
    case 'ObjectPattern':
      return (pattern.properties as Node[]).flatMap((one) => patternIds((one.type === 'RestElement' ? one.argument : one.value) as Node));
    case 'ArrayPattern':
      return (pattern.elements as (Node | null)[]).flatMap((one) => (one ? patternIds(one) : []));
    case 'AssignmentPattern':
      return patternIds(pattern.left as Node);
    case 'RestElement':
      return patternIds(pattern.argument as Node);
    case 'TSParameterProperty':
      return patternIds(pattern.parameter as Node);
    default:
      return [];
  }
}

/** Whether an identifier at this place stands for a name in scope, rather than for a property or a label. */
function usesName(parent: Node, key: string): boolean {
  switch (parent.type) {
    case 'MemberExpression':
    case 'OptionalMemberExpression':
      return key !== 'property' || !!parent.computed;
    case 'ObjectProperty':
    case 'ObjectMethod':
    case 'ClassProperty':
    case 'ClassMethod':
    case 'ClassPrivateProperty':
    case 'ClassAccessorProperty':
      return key !== 'key' || !!parent.computed;
    case 'ExportSpecifier':
      return key === 'local';
    case 'ImportSpecifier':
    case 'ImportDefaultSpecifier':
    case 'ImportNamespaceSpecifier':
    case 'LabeledStatement':
    case 'BreakStatement':
    case 'ContinueStatement':
    case 'ExportNamespaceSpecifier':
    case 'ExportDefaultSpecifier':
    case 'MetaProperty':
    case 'TSEnumMember':
      return false;
    default:
      return true;
  }
}

/** The declaration a name refers to at a place in the code, or null when there is none or more than one. */
function bindingOf(tree: Tree, name: string, from: Node): Binding | null {
  for (let node: Node | undefined = from; node; node = tree.up.get(node)?.parent) {
    if (node === from || !SCOPES.has(node.type)) continue;
    const found = scopeOf(tree, node).get(name);
    if (found) return found.length === 1 ? found[0] : null;
  }
  return null;
}

/** The names a scope declares, each with every declaration of it there. */
function scopeOf(tree: Tree, scope: Node): Map<string, Binding[]> {
  const cached = tree.scopes.get(scope);
  if (cached) return cached;
  const names = new Map<string, Binding[]>();
  const add = (id: Node, binding: Omit<Binding, 'id'>): void => {
    const list = names.get(id.name as string) ?? [];
    list.push({ id, ...binding });
    names.set(id.name as string, list);
  };
  const declare = (statement: Node): void => {
    switch (statement.type) {
      case 'VariableDeclaration': {
        const kind = statement.kind === 'const' || statement.kind === 'let' || statement.kind === 'var' ? statement.kind : 'other';
        for (const declarator of statement.declarations as Node[]) {
          for (const id of patternIds(declarator.id as Node)) add(id, { kind, declarator, declaration: statement });
        }
        break;
      }
      case 'FunctionDeclaration':
        if (statement.id) add(statement.id as Node, { kind: 'function', fn: statement });
        break;
      case 'ImportDeclaration':
        for (const specifier of statement.specifiers as Node[]) add(specifier.local as Node, { kind: 'import', specifier, declaration: statement });
        break;
      case 'ExportNamedDeclaration':
      case 'ExportDefaultDeclaration':
        if (isNode(statement.declaration)) declare(statement.declaration);
        break;
      default:
        for (const id of declaredBy(statement)) add(id, { kind: 'other' });
    }
  };
  // `var` belongs to the whole function, wherever in it it stands.
  const hoisted = (body: Node): void => {
    const visit = (node: Node, top: boolean): void => {
      if (FUNCTIONS.has(node.type)) return;
      if (node.type === 'VariableDeclaration' && node.kind === 'var' && !top) declare(node);
      for (const key in node) {
        if (SKIPPED_KEYS.has(key)) continue;
        const value = node[key];
        if (Array.isArray(value)) for (const item of value) isNode(item) && visit(item, false);
        else if (isNode(value)) visit(value, false);
      }
    };
    for (const statement of (body.type === 'BlockStatement' || body.type === 'Program' ? body.body : []) as Node[]) visit(statement, true);
  };
  switch (scope.type) {
    case 'Program':
      (scope.body as Node[]).forEach(declare);
      hoisted(scope);
      break;
    case 'BlockStatement':
    case 'StaticBlock':
      (scope.body as Node[]).forEach(declare);
      break;
    case 'SwitchStatement':
      for (const branch of scope.cases as Node[]) (branch.consequent as Node[]).forEach(declare);
      break;
    case 'ForStatement':
      if (isNode(scope.init)) declare(scope.init);
      break;
    case 'ForInStatement':
    case 'ForOfStatement':
      declare(scope.left as Node);
      break;
    case 'CatchClause':
    case 'ClassExpression':
      for (const id of declaredBy(scope)) add(id, { kind: 'other' });
      break;
    default:
      for (const param of scope.params as Node[]) for (const id of patternIds(param)) add(id, { kind: 'param', fn: scope });
      if (scope.type === 'FunctionExpression' && scope.id) add(scope.id as Node, { kind: 'other' });
      hoisted(scope.body as Node);
  }
  tree.scopes.set(scope, names);
  return names;
}

/** Every place that uses a declared name. */
function usesOf(tree: Tree, binding: Binding): Node[] {
  return (tree.uses.get(binding.id.name as string) ?? []).filter((use) => bindingOf(tree, binding.id.name as string, use) === binding);
}

/**
 * Whether the rest of the code leaves a name's value as it is. A string cannot be changed, so it
 * may be used anywhere the name is not assigned anew. An object or a list could be changed by
 * whatever it is handed to: every other use must only read a property of it.
 */
function unchanged(tree: Tree, binding: Binding, followed: Node, value: Value): boolean {
  const plain = leavesOf(value) !== null;
  return usesOf(tree, binding).every((use) => use === followed || (plain ? !writes(tree, use) : harmlessRead(tree, use)));
}

/** Whether a name, or a property read from it, is given a new value at this place. */
function writes(tree: Tree, node: Node): boolean {
  const link = tree.up.get(node);
  if (!link) return false;
  const { parent, key } = link;
  switch (parent.type) {
    case 'AssignmentExpression':
    case 'ForInStatement':
    case 'ForOfStatement':
    case 'AssignmentPattern':
      return key === 'left';
    case 'UpdateExpression':
    case 'ArrayPattern':
    case 'RestElement':
      return true;
    case 'UnaryExpression':
      return parent.operator === 'delete';
    case 'ObjectProperty':
      return key === 'value' && tree.up.get(parent)?.parent.type === 'ObjectPattern';
    default:
      return false;
  }
}

const isMember = (node: Node): boolean => node.type === 'MemberExpression' || node.type === 'OptionalMemberExpression';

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
  const self = bindingOf(tree, (fn.id as Node).name as string, fn.id as Node);
  return !self || usesOf(tree, self).some((use) => writes(tree, use));
}

/** Whether a declaration is the one of this function. */
function declares(binding: Binding, fn: Node): boolean {
  return (binding.kind === 'function' && binding.fn === fn) || (binding.kind === 'const' && binding.declarator?.init === fn);
}

/**
 * The name of a component declared at the top of its file, null for an unnamed default
 * export, or undefined for a function that is not such a component.
 */
function componentName(tree: Tree, fn: Node): string | null | undefined {
  const link = tree.up.get(fn);
  if (!link) return undefined;
  const top = (node: Node): boolean => {
    const above = tree.up.get(node)?.parent;
    return above?.type === 'Program' || (above?.type === 'ExportNamedDeclaration' && tree.up.get(above)?.parent.type === 'Program');
  };
  if (link.parent.type === 'ExportDefaultDeclaration') return fn.id ? ((fn.id as Node).name as string) : null;
  if (fn.type === 'FunctionDeclaration') return fn.id && top(fn) ? ((fn.id as Node).name as string) : undefined;
  if ((fn.type === 'ArrowFunctionExpression' || fn.type === 'FunctionExpression') && link.parent.type === 'VariableDeclarator' && link.key === 'init') {
    const declarator = link.parent;
    const declaration = tree.up.get(declarator)?.parent;
    if ((declarator.id as Node).type === 'Identifier' && declaration?.kind === 'const' && top(declaration)) return (declarator.id as Node).name as string;
  }
  return undefined;
}

/** Whether a component names itself: then an element of it may be rendered by another of it. */
function rendersItself(tree: Tree, fn: Node): boolean {
  const name = componentName(tree, fn);
  if (!name) return false;
  let found = false;
  const visit = (node: Node): void => {
    if (found) return;
    if ((node.type === 'Identifier' || node.type === 'JSXIdentifier') && node.name === name && node !== fn.id) found = true;
    for (const key in node) {
      if (SKIPPED_KEYS.has(key)) continue;
      const value = node[key];
      if (Array.isArray(value)) for (const item of value) isNode(item) && visit(item);
      else if (isNode(value)) visit(value);
    }
  };
  visit(fn);
  return found;
}

/** Whether a file exports this function under a name: `default`, or the name another file imports. */
function exportsAs(tree: Tree, fn: Node, exported: string): boolean {
  const link = tree.up.get(fn)!;
  if (exported === 'default' && link.parent.type === 'ExportDefaultDeclaration') return true;
  const name = componentName(tree, fn);
  if (exported !== 'default' && name === exported) {
    const declaration = fn.type === 'FunctionDeclaration' ? fn : tree.up.get(link.parent)?.parent;
    if (declaration && tree.up.get(declaration)?.parent.type === 'ExportNamedDeclaration') return true;
  }
  for (const statement of tree.program.body as Node[]) {
    if (exported === 'default' && statement.type === 'ExportDefaultDeclaration' && (statement.declaration as Node).type === 'Identifier') {
      const declaration = statement.declaration as Node;
      const binding = bindingOf(tree, declaration.name as string, declaration);
      if (binding && declares(binding, fn)) return true;
    }
    if (statement.type === 'ExportNamedDeclaration' && !statement.source) {
      for (const specifier of statement.specifiers as Node[]) {
        if (specifier.type !== 'ExportSpecifier' || moduleName(specifier.exported as Node) !== exported) continue;
        const local = specifier.local as Node;
        const binding = bindingOf(tree, local.name as string, local);
        if (binding && declares(binding, fn)) return true;
      }
    }
  }
  return false;
}

// ---- Modules ----

/** The one file of the project an import names, the way a bundler finds it, or null when that is not one file. */
export function resolveModule(files: Files, from: string, source: string): string | null {
  const bases = /^\.\.?\//.test(source) ? [posix.join(posix.dirname(from), source)] : aliasTargets(files.aliases(), source);
  const found = new Set<string>();
  for (const base of bases) {
    const path = posix.normalize(base);
    if (path === '..' || path.startsWith('../') || posix.isAbsolute(path)) continue;
    const tries = [path];
    // TypeScript lets `./a.js` name `a.ts`.
    const script = /\.([cm]?)jsx?$/.exec(path);
    if (script) tries.push(`${path.slice(0, -script[0].length)}.${script[1]}ts`, `${path.slice(0, -script[0].length)}.${script[1]}tsx`);
    for (const extension of EXTENSIONS) tries.push(path + extension, `${path}/index${extension}`);
    for (const one of tries) if (files.has(one)) found.add(one);
  }
  return found.size === 1 ? [...found][0] : null;
}

/** Where a module name may lead through `paths`: an exact pattern first, else the one with the longest prefix. */
function aliasTargets(aliases: Alias[], source: string): string[] {
  const exact = aliases.find((alias) => !alias.pattern.includes('*') && alias.pattern === source);
  if (exact) return exact.targets;
  let best: { alias: Alias; star: string; length: number } | null = null;
  for (const alias of aliases) {
    const at = alias.pattern.indexOf('*');
    if (at === -1) continue;
    const prefix = alias.pattern.slice(0, at);
    const suffix = alias.pattern.slice(at + 1);
    if (source.length < prefix.length + suffix.length || !source.startsWith(prefix) || !source.endsWith(suffix)) continue;
    if (!best || prefix.length > best.length) best = { alias, star: source.slice(prefix.length, source.length - suffix.length), length: prefix.length };
  }
  return best ? best.alias.targets.map((target) => target.replace('*', best!.star)) : [];
}
