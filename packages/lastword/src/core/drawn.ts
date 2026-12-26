import { type Node, SKIPPED_KEYS, attributeName, cleanJsxText, isNode, keyName, memberName, nameOf, unwrap, within } from './ast.js';
import { type Binding, type Tree, TYPE_KEYS, bindingOf } from './tree.js';

/**
 * What a component draws at one place where it is used, as a text that two codes share when they come to the same there.
 * The code is read with the props of that place: a condition on one that is fixed, or not given, is worked out. So a
 * component that got a new prop reads as before at a place that does not give it. What is not certain reads as other code.
 */

/** A value that the code writes out. Anything else is read as a text that stands for it. */
class Fixed {
  constructor(readonly value: string | number | boolean | null | undefined) {}
  toString(): string {
    return JSON.stringify(this.value) ?? 'undefined';
  }
}
type Read = Fixed | string;

const UNDEFINED = new Fixed(undefined);
/** A prop whose value is not fixed. */
const GIVEN = 'given';

/** The props that a component gets at one place. */
export interface Props {
  given: Map<string, Read>;
  /** Whether a spread may give others too. */
  spread: boolean;
}

/** Calls that put class names together, and leave out what is empty. */
const CLASS_NAMES = /^(cn|cx|clsx|class[nN]ames|twMerge|twJoin)$/;
/** Attributes that React writes with the word `false`. It leaves any other out. */
const SAYS_FALSE = /^(aria-|data-|contentEditable$|draggable$|spellCheck$)/;

const isTrue = (read: Read): boolean => !(read instanceof Fixed) || !!read.value;
const isEmpty = (read: Read): boolean => read instanceof Fixed && (read.value === '' || read.value === null || read.value === undefined || typeof read.value === 'boolean');

export function propsAt(tree: Tree, element: Node): Props {
  const reader = new Reader(tree);
  const given = new Map<string, Read>();
  let spread = false;
  for (const attribute of (element.openingElement as Node).attributes as Node[]) {
    if (attribute.type === 'JSXAttribute') {
      const value = reader.valueOf(attribute);
      given.set(attributeName(attribute), value instanceof Fixed ? value : GIVEN);
    } else {
      spread = true;
      for (const name of given.keys()) given.set(name, GIVEN);
    }
  }
  if (reader.childrenOf(element).length) given.set('children', GIVEN);
  return { given, spread };
}

/** What `fn`, a component of this file, draws where it gets these props. */
export const drawnWith = (tree: Tree, fn: Node, props: Props): string => new Reader(tree, fn, props).component();

/** An element as it is written. */
export const writtenAs = (tree: Tree, element: Node): string => String(new Reader(tree).read(element));

class Reader {
  /** What constants hold, by their declarators. Undefined while one is worked out, for one that is made from itself. */
  private readonly constants = new Map<Node, Read | undefined>();
  /** What the component uses of the rest of its file. */
  private readonly outside = new Map<Node, Node>();

  constructor(
    private readonly tree: Tree,
    private readonly fn?: Node,
    private readonly props: Props = { given: new Map(), spread: true },
  ) {}

  component(): string {
    const { async, params, body } = this.fn!;
    const [, ...others] = params as Node[];
    const pattern = this.pattern();
    const drawn = [
      `${async}`,
      pattern ? this.unread(pattern) : '',
      ...others.map((param) => this.read(param)),
      (body as Node).type === 'BlockStatement' ? this.statements(body as Node) : `return ${this.read(body as Node)}`,
    ];
    // One may use another, which is added while they are read.
    for (const [id, held] of this.outside) drawn.push(`${id.name} is ${this.read(held)}`);
    return drawn.join('\n');
  }

  read(node: Node): Read {
    switch (node.type) {
      case 'StringLiteral':
      case 'NumericLiteral':
      case 'BooleanLiteral':
        return new Fixed(node.value as string | number | boolean);
      case 'NullLiteral':
        return new Fixed(null);
      case 'TemplateLiteral':
        return this.template(node);
      case 'Identifier':
        return this.name(node);
      case 'MemberExpression':
      case 'OptionalMemberExpression':
        return this.member(node);
      case 'ConditionalExpression':
      case 'IfStatement':
        return this.choice(node);
      case 'LogicalExpression': {
        const left = this.read(node.left as Node);
        if (!(left instanceof Fixed)) return `(${left} ${node.operator} ${this.read(node.right as Node)})`;
        const goesOn = node.operator === '&&' ? left.value : node.operator === '||' ? !left.value : left.value === null || left.value === undefined;
        return goesOn ? this.read(node.right as Node) : left;
      }
      case 'UnaryExpression': {
        const value = this.read(node.argument as Node);
        return node.operator === '!' && value instanceof Fixed ? new Fixed(!value.value) : `${node.operator} ${value}`;
      }
      case 'BinaryExpression':
        return compared(this.read(node.left as Node), String(node.operator), this.read(node.right as Node));
      case 'CallExpression':
        return this.joined(node) ?? this.plain(node);
      case 'ObjectExpression':
        return `{${this.all(node.properties as Node[])}}`;
      case 'ObjectProperty': {
        const value = this.read(node.value as Node);
        return value === UNDEFINED ? '' : `${keyName(node) ?? `[${this.read(node.key as Node)}]`}:${value}`;
      }
      case 'SpreadElement':
      case 'JSXSpreadAttribute': {
        const value = this.read(node.argument as Node);
        return !isTrue(value) || value === '{}' ? '' : `...${value}`;
      }
      case 'JSXElement': {
        const name = nameOf(node);
        const held = name.type === 'JSXIdentifier' && /^[A-Z]/.test(name.name as string) ? this.name(name) : null;
        const tag = held instanceof Fixed ? String(held.value) : name.type === 'JSXIdentifier' ? (name.name as string) : this.plain(name);
        const attributes = ((node.openingElement as Node).attributes as Node[]).map((one) => this.attribute(one, /^[a-z]/.test(tag)));
        return `<${[tag, ...attributes].filter(Boolean).join(' ')}>${this.childrenOf(node).join('')}</>`;
      }
      case 'JSXFragment':
        return `<>${this.childrenOf(node).join('')}</>`;
      case 'BlockStatement':
        return `{${this.statements(node)}}`;
      case 'ReturnStatement':
        return `return ${node.argument ? this.read(node.argument as Node) : UNDEFINED}`;
      case 'VariableDeclaration':
        return this.declared(node);
      default:
        return this.plain(unwrap(node));
    }
  }

  /** The value of an attribute. */
  valueOf(attribute: Node): Read {
    const value = attribute.value as Node | null;
    if (!value) return new Fixed(true);
    return this.read(value.type === 'JSXExpressionContainer' ? (value.expression as Node) : value);
  }

  /** What is between the tags of an element, but for what puts nothing on the page. */
  childrenOf(element: Node): string[] {
    return (element.children as Node[]).flatMap((child): string[] => {
      if (child.type === 'JSXText') return cleanJsxText(child.value as string) ? [String(new Fixed(cleanJsxText(child.value as string)))] : [];
      if (child.type !== 'JSXExpressionContainer') return [String(this.read(child))];
      if ((child.expression as Node).type === 'JSXEmptyExpression') return [];
      const value = this.read(child.expression as Node);
      return isEmpty(value) ? [] : [String(value)];
    });
  }

  private attribute(node: Node, host: boolean): string {
    if (node.type !== 'JSXAttribute') return String(this.read(node));
    const name = attributeName(node) || this.plain(node.name as Node);
    const value = this.valueOf(node);
    if (value instanceof Fixed) {
      if (value.value === undefined || (host && (value.value === null || (value.value === false && !SAYS_FALSE.test(name))))) return '';
    }
    return `${name}=${name === 'className' ? tidy(value) : value}`;
  }

  /** Any other code: its kind, and what it is made of, without the types. */
  private plain(node: Node): string {
    const parts: Read[] = [];
    for (const key in node) {
      if (SKIPPED_KEYS.has(key) || TYPE_KEYS.has(key) || key === 'type' || key === 'start' || key === 'end') continue;
      const value = node[key];
      if (Array.isArray(value)) parts.push(`[${this.all(value.filter(isNode))}]`);
      else if (isNode(value)) parts.push(this.read(value));
      else if (value) parts.push(String(value));
    }
    return `${node.type}(${parts.join()})`;
  }

  private all(nodes: Node[]): string {
    return nodes.map((node) => String(this.read(node))).filter(Boolean).join();
  }

  private statements(block: Node): string {
    return (block.body as Node[]).map((statement) => String(this.read(statement))).filter(Boolean).join('\n');
  }

  private choice({ type, test, consequent, alternate }: Node): Read {
    const tested = this.read(test as Node);
    const read = (branch: unknown): Read => (isNode(branch) ? this.read(branch) : '');
    if (!(tested instanceof Fixed)) return `(${tested} ? ${read(consequent)} : ${read(alternate)})`;
    const taken = tested.value ? consequent : alternate;
    return type === 'IfStatement' && isNode(taken) && taken.type === 'BlockStatement' ? this.statements(taken) : read(taken);
  }

  private template({ quasis, expressions }: Node): Read {
    let words = '';
    const parts: string[] = [];
    (quasis as Node[]).forEach((quasi, index) => {
      words += (quasi.value as { cooked?: string | null }).cooked ?? '';
      const put = (expressions as Node[])[index];
      const value = put && this.read(put);
      if (value instanceof Fixed) words += value.value;
      else if (value) {
        parts.push(String(new Fixed(words)), value);
        words = '';
      }
    });
    return parts.length ? [...parts, String(new Fixed(words))].join('+') : new Fixed(words);
  }

  /** A list of words put together: `cn(…)`, or `[…].filter(Boolean).join(' ')`. */
  private joined({ callee, arguments: given }: Node): Read | null {
    const { type, name, object } = callee as Node;
    const args = given as Node[];
    if (type === 'Identifier' && CLASS_NAMES.test(name as string)) {
      const words = args.map((arg) => this.read(arg)).filter(isTrue);
      return words.every((word) => word instanceof Fixed) ? new Fixed(words.map(({ value }) => value).join(' ')) : `${name}(${words.join()})`;
    }
    if (memberName(callee as Node) !== 'join' || args.length !== 1) return null;
    const items = this.items(unwrap(object as Node));
    const between = this.read(args[0]);
    if (!items) return null;
    const known = between instanceof Fixed && items.every((item) => item instanceof Fixed);
    return known ? new Fixed(items.map(({ value }) => value).join(String(between.value))) : `[${items.join()}].join(${between})`;
  }

  /** The items of a list that is written out, also when those that are empty are filtered out of it. */
  private items(node: Node): Read[] | null {
    if (node.type === 'ArrayExpression') {
      const items = node.elements as (Node | null)[];
      return items.every((item) => item && item.type !== 'SpreadElement') ? items.map((item) => this.read(item!)) : null;
    }
    if (node.type !== 'CallExpression' || memberName(node.callee as Node) !== 'filter') return null;
    const [by] = node.arguments as Node[];
    if (by?.type !== 'Identifier' || by.name !== 'Boolean') return null;
    return this.items(unwrap((node.callee as Node).object as Node))?.filter(isTrue) ?? null;
  }

  private member(node: Node): Read {
    const object = unwrap(node.object as Node);
    const property = node.computed ? this.read(node.property as Node) : null;
    const name = property instanceof Fixed ? String(property.value) : memberName(node);
    if (name === null) return `${this.read(object)}[${property}]`;
    if (this.isProps(object)) return this.prop(name);
    return this.held(object, name) ?? `${this.read(object)}.${name}`;
  }

  /** What an object that is written out holds under a name, or null when that is not certain. */
  private held(object: Node, name: string): Read | null {
    let written = object;
    if (object.type === 'Identifier') {
      const binding = bindingOf(this.tree, object.name as string, object);
      if (binding?.kind !== 'const' || binding.declarator!.id !== binding.id || !isNode(binding.declarator!.init)) return null;
      written = unwrap(binding.declarator!.init);
    }
    if (written.type !== 'ObjectExpression') return null;
    const properties = written.properties as Node[];
    if (!properties.every((one) => one.type === 'ObjectProperty' && keyName(one) !== null)) return null;
    const found = properties.findLast((one) => keyName(one) === name);
    return found ? this.read(found.value as Node) : UNDEFINED;
  }

  private name(node: Node): Read {
    const name = node.name as string;
    if (name === 'undefined') return UNDEFINED;
    const binding = bindingOf(this.tree, name, node);
    if (!binding) return name;
    const prop = this.propOf(binding);
    if (prop !== null) return prop;
    const { declarator, fn } = binding;
    if (binding.kind === 'const' && declarator!.id === binding.id && this.constant(declarator!) instanceof Fixed) return this.constant(declarator!)!;
    const held = binding.kind === 'function' ? fn : declarator?.init;
    // Of another component only its name is read: what changes in that one is said of it.
    if (this.fn && isNode(held) && node.type === 'Identifier' && !within(held, this.fn)) this.outside.set(binding.id, held);
    return name;
  }

  private constant(declarator: Node): Read | undefined {
    if (!this.constants.has(declarator)) {
      this.constants.set(declarator, undefined);
      if (isNode(declarator.init)) this.constants.set(declarator, this.read(declarator.init));
    }
    return this.constants.get(declarator);
  }

  /** A declaration, but for constants that are read where they are used. */
  private declared({ kind, declarations }: Node): string {
    const others = (declarations as Node[]).flatMap((declarator): string[] => {
      const { id, init } = declarator as Node & { id: Node };
      if (kind === 'const' && isNode(init)) {
        if (id.type === 'ObjectPattern' && this.isProps(init)) return [this.unread(id)].filter(Boolean);
        if (id.type === 'Identifier' && this.constant(declarator) instanceof Fixed) return [];
      }
      return [`${this.read(id)}=${isNode(init) ? this.read(init) : ''}`];
    });
    return others.length ? `${kind} ${others.join()}` : '';
  }

  // ---- Props ----

  /** What the component takes its props as: a name, or a pattern. */
  private pattern(): Node | undefined {
    const [first] = (this.fn?.params ?? []) as Node[];
    return first?.type === 'AssignmentPattern' ? (first.left as Node) : first;
  }

  private isProps(node: Node): boolean {
    const pattern = this.pattern();
    const inner = unwrap(node);
    return pattern?.type === 'Identifier' && inner.type === 'Identifier' && inner.name === pattern.name && bindingOf(this.tree, inner.name as string, inner)?.id === pattern;
  }

  /** What a name holds that was taken from the props, or null for any other. */
  private propOf({ id, kind, declarator }: Binding): Read | null {
    const pattern = kind === 'param' ? this.pattern() : kind === 'const' && isNode(declarator!.init) && this.isProps(declarator!.init) ? (declarator!.id as Node) : undefined;
    if (pattern?.type !== 'ObjectPattern') return null;
    for (const one of pattern.properties as Node[]) {
      if (one.type === 'RestElement') {
        if (one.argument === id) return this.others(pattern);
        continue;
      }
      const { value, fallback } = taken(one);
      const name = keyName(one);
      if (value === id && name !== null) return this.prop(name, fallback);
    }
    return null;
  }

  private prop(name: string, fallback?: Node): Read {
    const { given, spread } = this.props;
    const value = given.get(name) ?? (spread ? GIVEN : UNDEFINED);
    if (value instanceof Fixed) return value.value === undefined && fallback ? this.read(fallback) : value;
    return `props.${name}${fallback ? `=${this.read(fallback)}` : ''}`;
  }

  /** The props that a pattern does not name. */
  private others(pattern: Node): string {
    const named = (pattern.properties as Node[]).flatMap((one) => (one.type === 'RestElement' ? [] : (keyName(one) ?? []))).sort();
    const others = [...this.props.given].filter(([name]) => !named.includes(name)).map(([name, value]) => `${name}=${value}`);
    return others.length || this.props.spread ? `others(${others.join()}${this.props.spread ? ` but ${named.join()}` : ''})` : '{}';
  }

  /** What a pattern does with props besides giving them a name. */
  private unread(pattern: Node): string {
    if (pattern.type !== 'ObjectPattern') return '';
    return this.all((pattern.properties as Node[]).filter((one) => one.type !== 'RestElement' && (keyName(one) === null || taken(one).value.type !== 'Identifier')));
  }
}

/** The name that a property of a pattern is put under, and what it is when the prop is not given. */
function taken({ value }: Node): { value: Node; fallback?: Node } {
  const inner = value as Node;
  return inner.type === 'AssignmentPattern' ? { value: inner.left as Node, fallback: inner.right as Node } : { value: inner };
}

function compared(left: Read, operator: string, right: Read): Read {
  if (left instanceof Fixed && right instanceof Fixed) {
    const [one, other] = [left.value, right.value];
    if (operator === '===' || operator === '!==') return new Fixed((one === other) === (operator === '==='));
    if (operator === '==' || operator === '!=') return new Fixed((one == other) === (operator === '=='));
    if (operator === '+' && (typeof one === 'string' || typeof other === 'string')) return new Fixed(`${one}${other}`);
  }
  return `(${left} ${operator} ${right})`;
}

/** Class names, with the spaces between them that count. */
function tidy(value: Read): Read {
  if (value instanceof Fixed) return typeof value.value === 'string' ? new Fixed(value.value.replace(/\s+/g, ' ').trim()) : value;
  return value.replace(/(\\n|\s)+/g, ' ').replace(/\+" ?"$/, '').replace(/^" ?"\+/, '');
}
