import MagicString from 'magic-string';
import { type Node, keyName, parseStrict, someNode, unwrap } from '../core/ast.js';
import { PACKAGE } from '../shared/protocol.js';

/** Adds Last Word to a Vite or Next.js config, in the shapes it is sure of. Any other is for the person to change by hand. */

export type ConfigChange = { status: 'changed'; code: string } | { status: 'present' } | { status: 'unknown' };

const UNKNOWN: ConfigChange = { status: 'unknown' };

export function addToViteConfig(code: string, file = 'vite.config.ts'): ConfigChange {
  return change(code, file, 'lastWord', `${PACKAGE}/vite`, (exported, text) => {
    const config = configObject(exported);
    if (!config) return false;
    const properties = config.properties as Node[];
    const plugins = properties.find((property) => property.type === 'ObjectProperty' && keyName(property) === 'plugins');
    if (!plugins) {
      text.appendRight(config.start + 1, properties.length ? '\n  plugins: [lastWord()],' : ' plugins: [lastWord()] ');
      return true;
    }
    const list = plugins.value as Node;
    if (list.type !== 'ArrayExpression') return false;
    const [first] = list.elements as (Node | null)[];
    // In a list written one plugin to a line, the new one gets a line of its own.
    const lead = first ? code.slice(list.start + 1, first.start) : '';
    if (!first) text.appendRight(list.start + 1, 'lastWord()');
    else if (lead.includes('\n')) text.appendLeft(first.start, `lastWord(),${lead.slice(lead.lastIndexOf('\n'))}`);
    else text.appendRight(list.start + 1, 'lastWord(), ');
    return true;
  });
}

export function addToNextConfig(code: string, file = 'next.config.ts'): ConfigChange {
  return change(code, file, '{ withLastWord }', `${PACKAGE}/next`, (exported, text) => {
    if (exported.type === 'FunctionDeclaration' || exported.type === 'ClassDeclaration') return false;
    text.appendLeft(exported.start, 'withLastWord(');
    text.appendRight(exported.end, ')');
    return true;
  });
}

/** The lines a person adds to a config that was left alone. */
export function linesToAdd(kind: 'vite' | 'next', code: string): string {
  if (kind === 'vite') return `  import lastWord from '${PACKAGE}/vite';\n  // and in defineConfig:\n  plugins: [lastWord(), react()],`;
  if (code.includes('module.exports')) return `  const { withLastWord } = require('${PACKAGE}/next');\n  // and at the end:\n  module.exports = withLastWord(nextConfig);`;
  return `  import { withLastWord } from '${PACKAGE}/next';\n  // and at the end:\n  export default withLastWord(nextConfig);`;
}

/** Changes what a config exports and imports what that needs, and makes sure that the file then parses and calls it. */
function change(code: string, file: string, name: string, from: string, edit: (exported: Node, text: MagicString) => boolean): ConfigChange {
  if (code.includes(`'${from}'`) || code.includes(`"${from}"`)) return { status: 'present' };
  const statements = parseStrict(code, file)?.body as Node[] | undefined;
  const written = statements && whatIsExported(statements);
  const text = new MagicString(code);
  // What `require` gives of an ES module holds its default export under a name, so only a named one can be required like this.
  if (!statements || !written || (written.required && !name.startsWith('{')) || !edit(written.exported, text)) return UNKNOWN;
  if (written.required) addRequire(text, code, statements, name, from);
  else addImport(text, code, statements, name, from);
  const changed = parseStrict(text.toString(), file);
  const callsIt = (node: Node): boolean => node.type === 'CallExpression' && /^(lastWord|withLastWord)$/.test(String((node.callee as Node).name));
  return changed && someNode(changed, callsIt) ? { status: 'changed', code: text.toString() } : UNKNOWN;
}

/** What a config exports: by `export default`, or by the one `module.exports =` of a CommonJS file, which requires what it needs. */
function whatIsExported(statements: Node[]): { exported: Node; required: boolean } | null {
  const exported = statements.find((statement) => statement.type === 'ExportDefaultDeclaration')?.declaration as Node | undefined;
  if (exported) return { exported, required: false };
  if (statements.some((statement) => statement.type === 'ImportDeclaration')) return null;
  const assigned = statements.flatMap((statement) => {
    const expression = statement.type === 'ExpressionStatement' ? (statement.expression as Node) : null;
    return expression?.type === 'AssignmentExpression' && isModuleExports(expression.left as Node) ? [expression.right as Node] : [];
  });
  return assigned.length === 1 ? { exported: assigned[0], required: true } : null;
}

const isModuleExports = (node: Node): boolean =>
  node.type === 'MemberExpression' && !node.computed && (node.object as Node).name === 'module' && (node.property as Node).name === 'exports';

/** The object literal a config hands over, through `defineConfig(…)` and an arrow function. */
function configObject(exported: Node): Node | null {
  const node = unwrap(exported);
  if (node.type === 'ObjectExpression') return node;
  if (node.type === 'ArrowFunctionExpression') return configObject(node.body as Node);
  const [first] = node.type === 'CallExpression' ? (node.arguments as Node[]) : [];
  return first ? configObject(first) : null;
}

/** Adds an import after the last one, written as that one is: with or without a semicolon, in single or double quotes. */
function addImport(text: MagicString, code: string, statements: Node[], name: string, from: string): void {
  const last = statements.findLast((statement) => statement.type === 'ImportDeclaration');
  if (!last) return void text.appendLeft(topOf(statements), `import ${name} from '${from}';\n`);
  const written = code.slice(last.start, last.end);
  const quote = written.includes('"') && !written.includes("'") ? '"' : "'";
  text.appendRight(last.end, `\nimport ${name} from ${quote}${from}${quote}${written.endsWith(';') ? ';' : ''}`);
}

/** Adds a require at the top of a CommonJS file, in the quotes the file uses. */
function addRequire(text: MagicString, code: string, statements: Node[], name: string, from: string): void {
  const quote = code.includes('"') && !code.includes("'") ? '"' : "'";
  const end = /;[ \t]*$/m.test(code) ? ';' : '';
  text.appendLeft(topOf(statements), `const ${name} = require(${quote}${from}${quote})${end}\n`);
}

/** Where a first line goes: under what leads the file, such as `// @ts-check`, and above a comment that types the first statement. */
function topOf([first]: Node[]): number {
  const above = (first.leadingComments as { type: string; value: string; start: number }[] | undefined)?.at(-1);
  return above?.type === 'CommentBlock' && above.value.startsWith('*') ? above.start : first.start;
}
