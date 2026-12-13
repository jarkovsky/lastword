import { parse } from '@babel/parser';
import MagicString from 'magic-string';
import { type Node, isNode, walk } from '../core/ast.js';

/**
 * Adds Better Editor to a Vite or Next.js config file. These only handle the
 * shapes they are sure about; for anything else they return null and the
 * person is shown the two lines to add by hand.
 */

export type ConfigChange =
  | { status: 'changed'; code: string }
  | { status: 'present' }
  | { status: 'unknown' };

const mentions = (code: string): boolean => /['"]better-editor\/(vite|next)['"]/.test(code);

/** Parses a config file strictly: a file with any syntax error is left alone. */
function program(code: string, file: string): Node | null {
  try {
    const plugins = /\.[cm]?ts$/.test(file) ? ['typescript'] : [];
    return parse(code, { sourceType: 'module', plugins: plugins as never }).program as unknown as Node;
  } catch {
    return null;
  }
}

function bodyOf(root: Node): Node[] {
  const body = (root as unknown as { body?: unknown }).body;
  return Array.isArray(body) ? body.filter(isNode) : [];
}

/** Where a new import goes: after the last import, or at the very top. */
function importPosition(statements: Node[]): number {
  let position = 0;
  for (const statement of statements) if (statement.type === 'ImportDeclaration') position = statement.end;
  return position;
}

/**
 * Adds an import written the way the file's own imports are: with or without
 * a semicolon, in single or double quotes.
 */
function addImport(text: MagicString, statements: Node[], code: string, what: string, from: string): void {
  const imports = statements.filter((statement) => statement.type === 'ImportDeclaration');
  const sample = imports.length ? code.slice(imports[imports.length - 1].start, imports[imports.length - 1].end) : '';
  const semicolon = !sample || sample.trimEnd().endsWith(';') ? ';' : '';
  const quote = sample.includes('"') && !sample.includes("'") ? '"' : "'";
  const line = `import ${what} from ${quote}${from}${quote}${semicolon}`;
  const position = importPosition(statements);
  if (position) text.appendRight(position, `\n${line}`);
  else text.prepend(`${line}\n`);
}

function defaultExport(statements: Node[]): Node | null {
  const statement = statements.find((node) => node.type === 'ExportDefaultDeclaration');
  const declaration = statement ? (statement as unknown as { declaration?: unknown }).declaration : null;
  return isNode(declaration) ? declaration : null;
}

/** The object literal a Vite config hands over, through `defineConfig(...)` and arrow functions. */
function configObject(node: Node | null): Node | null {
  if (!node) return null;
  if (node.type === 'ObjectExpression') return node;
  if (node.type === 'TSSatisfiesExpression' || node.type === 'TSAsExpression' || node.type === 'ParenthesizedExpression') {
    const inner = (node as unknown as { expression?: unknown }).expression;
    return isNode(inner) ? configObject(inner) : null;
  }
  if (node.type === 'CallExpression') {
    const first = (node as unknown as { arguments?: unknown[] }).arguments?.[0];
    return isNode(first) ? configObject(first) : null;
  }
  if (node.type === 'ArrowFunctionExpression') {
    const body = (node as unknown as { body?: unknown }).body;
    return isNode(body) && body.type !== 'BlockStatement' ? configObject(body) : null;
  }
  return null;
}

export function addToViteConfig(code: string, file = 'vite.config.ts'): ConfigChange {
  if (mentions(code)) return { status: 'present' };
  const root = program(code, file);
  if (!root) return { status: 'unknown' };
  const statements = bodyOf(root);
  const object = configObject(defaultExport(statements));
  if (!object) return { status: 'unknown' };

  const text = new MagicString(code);
  const properties = ((object as unknown as { properties?: unknown[] }).properties ?? []).filter(isNode);
  const plugins = properties.find((property) => {
    const key = (property as unknown as { key?: { name?: string; value?: string } }).key;
    return property.type === 'ObjectProperty' && (key?.name === 'plugins' || key?.value === 'plugins');
  });
  if (plugins) {
    const value = (plugins as unknown as { value?: unknown }).value;
    if (!isNode(value) || value.type !== 'ArrayExpression') return { status: 'unknown' };
    const elements = ((value as unknown as { elements?: unknown[] }).elements ?? []).filter(isNode);
    const first = elements[0];
    // In a list written one plugin to a line, the new one gets a line of its own.
    const lead = first ? code.slice(value.start + 1, first.start) : '';
    if (!first) text.appendRight(value.start + 1, 'betterEditor()');
    else if (lead.includes('\n')) text.appendLeft(first.start, `betterEditor(),${lead.slice(lead.lastIndexOf('\n'))}`);
    else text.appendRight(value.start + 1, 'betterEditor(), ');
  } else {
    text.appendRight(object.start + 1, properties.length ? '\n  plugins: [betterEditor()],' : ' plugins: [betterEditor()] ');
  }
  addImport(text, statements, code, 'betterEditor', 'better-editor/vite');
  return verified(text.toString(), file);
}

export function addToNextConfig(code: string, file = 'next.config.ts'): ConfigChange {
  if (mentions(code)) return { status: 'present' };
  const root = program(code, file);
  if (!root) return { status: 'unknown' };
  const statements = bodyOf(root);
  const exported = defaultExport(statements);
  // A config that is declared inline as a function or class is not something to wrap blindly.
  if (!exported || exported.type === 'FunctionDeclaration' || exported.type === 'ClassDeclaration') return { status: 'unknown' };

  const text = new MagicString(code);
  text.appendLeft(exported.start, 'withBetterEditor(');
  text.appendRight(exported.end, ')');
  addImport(text, statements, code, '{ withBetterEditor }', 'better-editor/next');
  return verified(text.toString(), file);
}

/** A change is only offered when the result still parses and now has the plugin in it. */
function verified(code: string, file: string): ConfigChange {
  const root = program(code, file);
  if (!root) return { status: 'unknown' };
  let used = false;
  walk(root, (node) => {
    const callee = (node as unknown as { callee?: { name?: string } }).callee;
    if (node.type === 'CallExpression' && (callee?.name === 'betterEditor' || callee?.name === 'withBetterEditor')) used = true;
  });
  return used ? { status: 'changed', code } : { status: 'unknown' };
}
