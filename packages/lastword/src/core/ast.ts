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

/** Parses JavaScript or TypeScript, with JSX where the extension allows it. Returns null when the file cannot be parsed. */
export function parseSource(code: string, file: string): Node | null {
  const typescript = /\.[cm]?tsx?$/.test(file);
  const jsx = !/\.[cm]?ts$/.test(file);
  const plugins: string[] = [];
  if (typescript) plugins.push('typescript');
  if (jsx) plugins.push('jsx');
  try {
    const ast = parse(code, {
      sourceType: 'module',
      errorRecovery: true,
      plugins: plugins as never,
    });
    return ast.program as unknown as Node;
  } catch {
    return null;
  }
}

/** Parses a file and gives up on the first thing that is wrong with it. */
export function parseStrict(code: string, file: string): Node | null {
  const plugins: string[] = [];
  if (/\.[cm]?tsx?$/.test(file)) plugins.push('typescript');
  if (!/\.[cm]?ts$/.test(file)) plugins.push('jsx');
  try {
    return parse(code, { sourceType: 'module', plugins: plugins as never }).program as unknown as Node;
  } catch {
    return null;
  }
}

/** Visits every node depth-first, parents before children. */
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
