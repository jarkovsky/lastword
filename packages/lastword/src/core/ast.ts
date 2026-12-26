import { parse } from '@babel/parser';
import type { SourceRange } from '../shared/protocol.js';

/** A syntax tree node. Only the fields this package reads are typed. */
export interface Node {
  type: string;
  start: number;
  end: number;
  loc: { start: Position; end: Position };
  [key: string]: unknown;
}

export interface Position {
  line: number;
  column: number;
}

export const SKIPPED_KEYS = new Set(['loc', 'extra', 'leadingComments', 'trailingComments', 'innerComments']);

export function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && typeof (value as Node).type === 'string';
}

/** Parses JavaScript or TypeScript, with JSX where the extension allows it. Gives null when it cannot. */
const parser = (errorRecovery: boolean) => (code: string, file: string): Node | null => {
  const plugins: ('typescript' | 'jsx')[] = [];
  if (/\.[cm]?tsx?$/.test(file)) plugins.push('typescript');
  if (!/\.[cm]?ts$/.test(file)) plugins.push('jsx');
  try {
    return parse(code, { sourceType: 'module', errorRecovery, plugins }).program as unknown as Node;
  } catch {
    return null;
  }
};

/** Reads past a mistake where the parser can: a file is often looked at while it is being written. */
export const parseSource = parser(true);
/** Gives up on the first mistake. */
export const parseStrict = parser(false);

/** Each node directly under this one, in the order of its keys, with the key it is held under. */
export function eachChild(node: Node, visit: (child: Node, key: string) => void): void {
  for (const key in node) {
    if (SKIPPED_KEYS.has(key)) continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) if (isNode(item)) visit(item, key);
    } else if (isNode(value)) {
      visit(value, key);
    }
  }
}

/**
 * Visits every node depth-first, parents before children. It has its own loop rather than `eachChild`:
 * the stamp transform walks every file of the app on every save, and a call per child is a fifth slower.
 */
export function walk(root: Node, visit: (node: Node, parent: Node | null, key: string | null) => void): void {
  const step = (node: Node, parent: Node | null, key: string | null): void => {
    visit(node, parent, key);
    for (const childKey in node) {
      if (SKIPPED_KEYS.has(childKey)) continue;
      const value = node[childKey];
      if (Array.isArray(value)) {
        for (const item of value) if (isNode(item)) step(item, node, childKey);
      } else if (isNode(value)) {
        step(value, node, childKey);
      }
    }
  };
  step(root, null, null);
}

/** Whether a node of a tree passes the test: `root` first, every node before what is under it, stopping at the first that does. */
export function someNode(root: Node, test: (node: Node) => boolean): boolean {
  let found = test(root);
  if (!found) eachChild(root, (child) => (found ||= someNode(child, test)));
  return found;
}

/** The text of a string, or of a template with nothing put into it; null for anything else. */
export function stringValue(node: Node): string | null {
  if (node.type === 'StringLiteral') return node.value as string;
  if (node.type !== 'TemplateLiteral' || (node.quasis as Node[]).length !== 1) return null;
  return ((node.quasis as Node[])[0].value as { cooked?: string | null }).cooked ?? null;
}

/** How the page and the code are compared when a text is looked up: any white space is one space. */
export function normalizeText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Turns the raw text between JSX tags into the string React renders:
 * lines are trimmed, blank lines dropped, and the rest joined with single spaces.
 */
export function cleanJsxText(text: string): string {
  const lines = text.split(/\r\n|\n|\r/);
  let lastNonEmptyLine = 0;
  for (let i = 0; i < lines.length; i++) {
    if (/[^ \t]/.test(lines[i])) lastNonEmptyLine = i;
  }
  let result = '';
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i].replace(/\t/g, ' ');
    if (i !== 0) line = line.replace(/^ +/, '');
    if (i !== lines.length - 1) line = line.replace(/ +$/, '');
    if (!line) continue;
    if (i !== lastNonEmptyLine) line += ' ';
    result += line;
  }
  return result;
}

// ---- Reading syntax ----

export const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression', 'ObjectMethod', 'ClassMethod', 'ClassPrivateMethod']);
/** Expressions that only say what type their expression has: its value passes through them unchanged. */
export const WRAPPERS = new Set(['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'TSTypeAssertion', 'ParenthesizedExpression']);

/** Where a node is written in a file. */
export function rangeOf(node: Node, file: string): SourceRange {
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

export const within = (node: Node, outer: Node): boolean => node.start >= outer.start && node.end <= outer.end;
/** The name an element is written with, such as `p`, `Card` or `UI.Card`. */
export const nameOf = (element: Node): Node => (element.openingElement as Node).name as Node;
export const isHost = (name: Node): boolean => name.type === 'JSXIdentifier' && /^[a-z]/.test(name.name as string);
/** Whether a JSX element is one of the page's own, such as `p`, rather than a component. */
export const hostElement = (element: Node): boolean => isHost(nameOf(element));
export const tagOf = (element: Node): string => String(nameOf(element).name);
export const isMember = (node: Node): boolean => node.type === 'MemberExpression' || node.type === 'OptionalMemberExpression';

/** An attribute's name, or '' for a namespaced one such as `xlink:href`. */
export const attributeName = (attribute: Node): string =>
  (attribute.name as Node).type === 'JSXIdentifier' ? String((attribute.name as Node).name) : '';

/** Whether an element is React's fragment, which renders what is between its tags and nothing else. */
export function fragmentElement(element: Node): boolean {
  const name = nameOf(element);
  return (name.type === 'JSXIdentifier' ? name.name : name.type === 'JSXMemberExpression' ? (name.property as Node).name : null) === 'Fragment';
}

/** An expression without the type assertions and parentheses around it. */
export function unwrap(node: Node): Node {
  let inner = node;
  while (WRAPPERS.has(inner.type)) inner = inner.expression as Node;
  return inner;
}

/** The property a member expression reads by its name, or null when the code does not say which. */
export function memberName(node: Node): string | null {
  if (!isMember(node)) return null;
  const property = node.property as Node;
  if (!node.computed) return property.type === 'Identifier' ? (property.name as string) : null;
  return property.type === 'StringLiteral' ? (property.value as string) : null;
}

/** The property a member expression reads, by its name or its number, or null when the code does not say which. */
export function readName(member: Node): string | null {
  const property = member.property as Node;
  if (member.computed && property.type === 'NumericLiteral') return String(property.value);
  return memberName(member);
}

/** The key of an object's property, or null when it is computed. */
export function keyName(property: Node): string | null {
  const key = property.key as Node;
  if (property.computed) return null;
  if (key.type === 'Identifier') return key.name as string;
  if (key.type === 'StringLiteral') return key.value as string;
  if (key.type === 'NumericLiteral') return String(key.value);
  return null;
}

/** A name imported or exported: written as a name, or as a string. */
export function moduleName(node: Node): string | null {
  if (node.type === 'Identifier') return node.name as string;
  if (node.type === 'StringLiteral') return node.value as string;
  return null;
}

export function isMapCall(node: Node): boolean {
  if (node.type !== 'CallExpression' && node.type !== 'OptionalCallExpression') return false;
  return memberName(node.callee as Node) === 'map';
}

/** What a function returns: its expression body, or the value of each `return` of its own. */
export function returnsOf(fn: Node): Node[] {
  const body = fn.body as Node;
  if (body.type !== 'BlockStatement') return [body];
  const found: Node[] = [];
  const visit = (node: Node): void => {
    if (FUNCTIONS.has(node.type) || node.type === 'ClassDeclaration' || node.type === 'ClassExpression') return;
    if (node.type === 'ReturnStatement' && node.argument) found.push(node.argument as Node);
    eachChild(node, visit);
  };
  visit(body);
  return found;
}
