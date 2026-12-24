import { parse } from '@babel/parser';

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

const SKIPPED_KEYS = new Set(['loc', 'extra', 'leadingComments', 'trailingComments', 'innerComments']);

export function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && typeof (value as Node).type === 'string';
}

/** TypeScript where the extension says so, and JSX in every file but a plain `.ts` one. */
function pluginsFor(file: string): never {
  const plugins: string[] = [];
  if (/\.[cm]?tsx?$/.test(file)) plugins.push('typescript');
  if (!/\.[cm]?ts$/.test(file)) plugins.push('jsx');
  return plugins as never;
}

/** Parses JavaScript or TypeScript, with JSX where the extension allows it. Returns null when the file cannot be parsed. */
export function parseSource(code: string, file: string): Node | null {
  try {
    return parse(code, { sourceType: 'module', errorRecovery: true, plugins: pluginsFor(file) }).program as unknown as Node;
  } catch {
    return null;
  }
}

/** Parses a file and gives up on the first thing that is wrong with it. */
export function parseStrict(code: string, file: string): Node | null {
  try {
    return parse(code, { sourceType: 'module', plugins: pluginsFor(file) }).program as unknown as Node;
  } catch {
    return null;
  }
}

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
