import MagicString from 'magic-string';
import { type Node, keyName, parseStrict, someNode, unwrap } from '../core/ast.js';

/** Adds Last Word to a Vite or Next.js config, in the shapes it is sure of. Any other is for the person to change by hand. */

export type ConfigChange = { status: 'changed'; code: string } | { status: 'present' } | { status: 'unknown' };

const UNKNOWN: ConfigChange = { status: 'unknown' };

export function addToViteConfig(code: string, file = 'vite.config.ts'): ConfigChange {
  return change(code, file, 'lastWord', 'lastword/vite', (exported, text) => {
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
  return change(code, file, '{ withLastWord }', 'lastword/next', (exported, text) => {
    if (exported.type === 'FunctionDeclaration' || exported.type === 'ClassDeclaration') return false;
    text.appendLeft(exported.start, 'withLastWord(');
    text.appendRight(exported.end, ')');
    return true;
  });
}

/** The lines a person adds to a config that was left alone. */
export function linesToAdd(kind: 'vite' | 'next', code: string): string {
  if (kind === 'vite') return "  import lastWord from 'lastword/vite';\n  // and in defineConfig:\n  plugins: [lastWord(), react()],";
  if (code.includes('module.exports')) return "  const { withLastWord } = require('lastword/next');\n  // and at the end:\n  module.exports = withLastWord(nextConfig);";
  return "  import { withLastWord } from 'lastword/next';\n  // and at the end:\n  export default withLastWord(nextConfig);";
}

/** Changes what a config exports and imports what that needs, and makes sure that the file then parses and calls it. */
function change(code: string, file: string, name: string, from: string, edit: (exported: Node, text: MagicString) => boolean): ConfigChange {
  if (/['"]lastword\/(vite|next)['"]/.test(code)) return { status: 'present' };
  const statements = parseStrict(code, file)?.body as Node[] | undefined;
  const exported = statements?.find((statement) => statement.type === 'ExportDefaultDeclaration')?.declaration as Node | undefined;
  const text = new MagicString(code);
  if (!statements || !exported || !edit(exported, text)) return UNKNOWN;
  addImport(text, code, statements, name, from);
  const changed = parseStrict(text.toString(), file);
  const callsIt = (node: Node): boolean => node.type === 'CallExpression' && /^(lastWord|withLastWord)$/.test(String((node.callee as Node).name));
  return changed && someNode(changed, callsIt) ? { status: 'changed', code: text.toString() } : UNKNOWN;
}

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
  if (!last) return void text.prepend(`import ${name} from '${from}';\n`);
  const written = code.slice(last.start, last.end);
  const quote = written.includes('"') && !written.includes("'") ? '"' : "'";
  text.appendRight(last.end, `\nimport ${name} from ${quote}${from}${quote}${written.endsWith(';') ? ';' : ''}`);
}
