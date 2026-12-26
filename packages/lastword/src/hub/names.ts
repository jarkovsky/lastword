import { type Node, eachChild, isHost, isMember, isNode, parseStrict, stringValue } from '../core/ast.js';
import { patternIds } from '../core/tree.js';

/**
 * What a file brings that can be used elsewhere, and what it uses, each named by how it is used: `class:badge` in a
 * stylesheet, `string:badge` in a script, `import:Star`, `read:title`. No file is followed into another. So a name
 * says that something may be used, and not what is.
 */

const SCRIPT = /\.[cm]?[jt]sx?$/;
const STYLES = /\.(css|scss|sass|less|pcss|postcss|styl)$/;
/** Text with code in it. */
const MARKUP = /\.(mdx?|markdown|html?)$/;
/** The files that can use what another one brings. */
export const USING = /\.([cm]?[jt]sx?|css|scss|sass|less|pcss|postcss|styl|json|mdx?|markdown|html?|vue|svelte|astro)$/;

/** What a file brings, by what holds it there, such as the object a key is in. What the file has itself is held by ''. */
export type Brought = Map<string, Set<string>>;
/** How often a file uses each name. */
export type Uses = Map<string, number>;

export const isScript = (file: string): boolean => SCRIPT.test(file);

/** The name a file is imported by: without its ending, and that of its folder for an `index`. */
function baseOf(path: string): string {
  const [folder, name] = ['', ...path.split('/')].slice(-2);
  const base = name.replace(/(\.module)?\.\w+$/, '').replace(/^_/, '');
  return base === 'index' ? folder : base;
}

/** What a file brings, or null when it cannot be read. A file that is not there brings nothing. */
export function broughtBy(file: string, text: string | null): Brought | null {
  const brought: Brought = new Map([['', new Set()]]);
  if (text === null) return brought;
  brought.get('')!.add(`path:${baseOf(file)}`);
  const bring = (holder: string, ...names: string[]): void => {
    const held = brought.get(holder) ?? new Set();
    for (const name of names) held.add(name);
    brought.set(holder, held);
  };
  if (STYLES.test(file)) stylesBring(file, text, bring);
  else if (file.endsWith('.json')) keysBring(text, bring);
  else if (SCRIPT.test(file)) {
    const program = parseStrict(text, file);
    if (!program) return null;
    scriptBrings(program, file, bring);
  }
  return brought;
}

/** What a file uses. In one that cannot be read, any word may be a use of anything: `any:badge`. */
export function usedBy(file: string, text: string | null): Uses {
  const uses: Uses = new Map();
  const use = (...names: string[]): void => {
    for (const name of names) uses.set(name, (uses.get(name) ?? 0) + 1);
  };
  if (text === null) return uses;
  if (STYLES.test(file)) stylesUse(file, text, use);
  else if (!(file.endsWith('.json') && valuesUse(text, use))) {
    const program = SCRIPT.test(file) ? parseStrict(text, file) : null;
    if (program) scriptUses(program, use);
    // The words around the code are no use of it: tags, what is in braces, and the lines that import are.
    else use(...wordsOf(MARKUP.test(file) ? (text.match(/<[^<>]*>|\{[^{}]*\}|^(?:im|ex)port\b.*$/gm) ?? []).join(' ') : text).map((word) => `any:${word}`));
  }
  return uses;
}

type Tell = (...names: string[]) => void;
type Bring = (holder: string, ...names: string[]) => void;

const wordsOf = (text: string): string[] => text.match(/[\w$-]+/g) ?? [];

/** The words of a string, which may be class names. A part of one, as in `bg-brand`, may name a colour of a theme. */
function useString(text: string, use: Tell): void {
  for (const word of wordsOf(text)) {
    use(`string:${word}`);
    const parts = word.split(/([-_]+)/);
    for (let from = 2; from < parts.length; from += 2) {
      for (let to = from + 1; to <= parts.length; to += 2) use(`part:${parts.slice(from, to).join('')}`);
    }
  }
  if (text.includes('/')) use(`path:${baseOf(text)}`);
}

// ---- Stylesheets ----

const found = (text: string, pattern: RegExp): string[] => [...text.matchAll(pattern)].map((match) => match[1]);

/** A stylesheet as its selectors, all else in it, and the files it names. Comments, strings and addresses are out of both. */
function readStyles(file: string, text: string): { selectors: string; rest: string; paths: string[] } {
  const line = file.endsWith('.css') ? '' : '|\\/\\/.*';
  const paths = [...found(text, /@(?:import|use|forward)\s+(?:url\()?\s*["']?([^"');]+)/g), ...found(text, /url\(\s*["']?([^"')]+)/g)];
  const plain = text.replace(new RegExp(`\\/\\*[\\s\\S]*?\\*\\/|"(?:\\\\.|[^"\\\\\\n])*"|'(?:\\\\.|[^'\\\\\\n])*'|url\\([^)]*\\)${line}`, 'g'), ' ');
  // Without braces, a line that sets nothing is a selector.
  const heads = /\.(sass|styl)$/.test(file) ? /^(?!\s*[@$\w-]+\s*[:(=]|\s*@).*$/gm : /[^{};]*(?=\{)/g;
  const selectors: string[] = [];
  const rest = plain.replace(heads, (head) => {
    if (head.trim().startsWith('@')) return head;
    selectors.push(head);
    return ' ';
  });
  return { selectors: selectors.join('\n'), rest, paths };
}

const CLASSES = /[.%](-?[A-Za-z_][\w-]*)/g;
const IDS = /#(-?[A-Za-z_][\w-]*)/g;

function stylesBring(file: string, text: string, bring: Bring): void {
  const { selectors, rest } = readStyles(file, text);
  for (const name of found(selectors, CLASSES)) bring('', `class:${name}`, `string:${name}`, ...(/\.module\.\w+$/.test(file) ? [`read:${name}`] : []));
  for (const name of found(selectors, IDS)) bring('', `id:${name}`, `string:${name}`);
  // `&-wide` in `.card` is `card-wide`.
  for (const name of found(selectors, /&[-_]+([\w-]+)/g)) bring('', `part:${name}`);
  const named = found(rest, /@(?:keyframes|layer|mixin|function|utility)\s+([\w\s,-]+)/g).flatMap((names) => names.split(/[\s,]+/).filter(Boolean));
  const set = found(rest, /(--[\w-]+|[$@][\w-]+)\s*:/g);
  for (const name of [...named, ...set, ...found(rest, /\bcontainer(?:-name)?\s*:\s*([\w-]+)/g)]) bring('', `word:${name}`, `string:${name}`);
  // Tailwind makes classes of these: `--color-brand` gives `bg-brand`.
  if (rest.includes('@theme')) for (const name of set) bring('', `part:${name.replace(/^--[a-z]+-/, '')}`);
}

function stylesUse(file: string, text: string, use: Tell): void {
  const { selectors, rest, paths } = readStyles(file, text);
  for (const name of found(selectors, CLASSES)) use(`class:${name}`);
  for (const name of found(selectors, IDS)) use(`id:${name}`);
  for (const names of found(rest, /(?:@apply|@extend|\bcomposes\s*:)([^;}]*)/g)) {
    useString(names, use);
    for (const name of wordsOf(names)) use(`class:${name}`);
  }
  for (const word of rest.match(/[\w$@-]+/g) ?? []) use(`word:${word}`);
  for (const path of paths) use(`path:${baseOf(path)}`);
}

// ---- JSON ----

function keysBring(text: string, bring: Bring): void {
  const visit = (value: unknown, holder: string): void => {
    if (typeof value !== 'object' || value === null) return;
    if (Array.isArray(value)) return value.forEach((one) => visit(one, holder));
    bring(holder);
    for (const [key, one] of Object.entries(value)) {
      // Read as a member, by its name in a string, or, for a package, imported.
      bring(holder, `read:${key}`, `string:${key}`, `path:${key}`);
      visit(one, `${holder}/${key}`);
    }
  };
  try {
    visit(JSON.parse(text), '');
  } catch {
    // Not JSON a page could read.
  }
}

function valuesUse(text: string, use: Tell): boolean {
  try {
    JSON.parse(text, (key, value) => {
      if (key) use(`key:${key}`);
      if (typeof value === 'string') useString(value, use);
      return value;
    });
    return true;
  } catch {
    return false;
  }
}

// ---- Scripts ----

/** What the name of a key, a member or an attribute says, when it is written out. */
function keyOf(node: Node): string | null {
  const key = (node.key ?? node.id ?? node.name) as Node;
  if (node.computed) return null;
  return typeof key.name === 'string' ? key.name : typeof key.value === 'string' ? key.value : null;
}

const leftmost = (name: Node): string => {
  let first = name;
  while (isNode(first.left) || isNode(first.object)) first = (first.left ?? first.object) as Node;
  return String(first.name);
};

/** The names a declaration gives. */
const declaredIn = (node: Node): string[] =>
  (node.type === 'VariableDeclaration' ? (node.declarations as Node[]).flatMap((one) => patternIds(one.id as Node)) : isNode(node.id) ? [node.id] : []).map(({ name }) => String(name));

const TYPES = new Set(['TSInterfaceDeclaration', 'TSTypeAliasDeclaration', 'TSEnumDeclaration', 'ClassDeclaration']);
const MEMBERS = new Set(['TSPropertySignature', 'TSMethodSignature', 'TSEnumMember', 'ClassProperty', 'ClassMethod', 'ClassAccessorProperty']);

function scriptBrings(program: Node, file: string, bring: Bring): void {
  const visit = (node: Node, holder: string): void => {
    let within = holder;
    const name = isNode(node.id) && node.id.type === 'Identifier' ? String(node.id.name) : null;
    if (name && (node.type === 'VariableDeclarator' || node.type === 'FunctionDeclaration' || TYPES.has(node.type))) {
      if (TYPES.has(node.type)) bring('', `type:${name}`);
      bring((within = `${holder}/${name}`));
    }
    if (node.type === 'DirectiveLiteral' && node.value === 'use client') bring('', 'client:');
    else if (node.type === 'ExportDefaultDeclaration') bring('', `default:${baseOf(file)}`);
    else if (node.type === 'ExportNamedDeclaration') {
      const names = [...(node.specifiers as Node[]).map((one) => String((one.exported as Node).name ?? (one.exported as Node).value)), ...(isNode(node.declaration) ? declaredIn(node.declaration) : [])];
      for (const one of names) bring('', ...(one === 'default' ? [`default:${baseOf(file)}`] : [`import:${one}`, `read:${one}`, `type:${one}`]));
    } else if (node.type === 'ObjectExpression') {
      for (const property of node.properties as Node[]) {
        const key = property.type === 'SpreadElement' ? null : keyOf(property);
        if (key !== null) bring(holder, `read:${key}`, ...(/(^|\/)tailwind\.config\.\w+$/.test(file) ? [`part:${key}`] : []));
        visit((property.type === 'ObjectProperty' ? property.value : property) as Node, key === null ? holder : `${holder}/${key}`);
      }
      return;
    } else if (MEMBERS.has(node.type)) {
      const key = keyOf(node);
      if (key !== null) bring(holder, `read:${key}`, ...(node.type.startsWith('TSM') || node.type.startsWith('TSP') ? [`attribute:${key}`, `key:${key}`] : []));
      if (key !== null) within = `${holder}/${key}`;
    } else if (Array.isArray(node.params)) {
      // What a component takes. It is used where the component is.
      const component = within.slice(within.lastIndexOf('/') + 1) || baseOf(file);
      for (const param of node.params as Node[]) {
        const taken = (param.type === 'AssignmentPattern' ? param.left : param) as Node;
        for (const one of (taken.type === 'ObjectPattern' ? taken.properties : []) as Node[]) {
          const key = one.type === 'RestElement' ? null : keyOf(one);
          if (key !== null) bring(within, `attribute:${component}.${key}`);
        }
      }
    }
    // A style written on an element is read by nothing else.
    if (node.type !== 'JSXAttribute' || keyOf(node) !== 'style') eachChild(node, (child) => visit(child, within));
  };
  visit(program, '');
}

/** Text for people that an element of the page is given. */
const PLAIN = new Set(['alt', 'title', 'placeholder', 'aria-label']);
/** Calls that put class names together, some of them by the keys of an object. */
const JOINS = /^(clsx|cx|cn|cva|tv|class(names|list)?)$/i;

function scriptUses(program: Node, use: Tell): void {
  const server = !(program.directives as Node[]).some((one) => (one.value as Node).value === 'use client');
  const imported = (path: Node, names: string[]): void => {
    const from = stringValue(path);
    if (from === null) return;
    // A package goes by its whole name.
    use(`path:${baseOf(from)}`, ...(/^[./]/.test(from) ? [] : [`path:${from}`]));
    for (const name of names) use(name === 'default' ? `default:${baseOf(from)}` : `import:${name}`);
  };
  const visit = (node: Node, joins: boolean): void => {
    let joined = joins;
    switch (node.type) {
      case 'ImportDeclaration':
        return imported(node.source as Node, (node.specifiers as Node[]).flatMap((one) => (one.type === 'ImportDefaultSpecifier' ? 'default' : isNode(one.imported) ? String(one.imported.name ?? one.imported.value) : [])));
      case 'ExportAllDeclaration':
        return imported(node.source as Node, []);
      case 'ExportNamedDeclaration':
        if (isNode(node.source)) return imported(node.source, (node.specifiers as Node[]).map((one) => String((one.local as Node | undefined)?.name)));
        break;
      case 'ImportExpression':
        imported(node.source as Node, ['default']);
        break;
      case 'StringLiteral':
        return useString(String(node.value), use);
      case 'TemplateElement':
        return useString(String((node.value as { raw: string }).raw), use);
      case 'ObjectPattern':
      case 'ObjectExpression':
        for (const one of node.properties as Node[]) {
          const key = one.type === 'RestElement' || one.type === 'SpreadElement' ? null : keyOf(one);
          if (key === null) continue;
          use(`${node.type === 'ObjectPattern' ? 'read' : 'key'}:${key}`);
          if (joins && node.type === 'ObjectExpression') useString(key, use);
        }
        break;
      case 'JSXMemberExpression':
        use(`read:${(node.property as Node).name}`);
        break;
      case 'JSXOpeningElement': {
        const component = isHost(node.name as Node) ? null : String(((node.name as Node).property as Node | undefined)?.name ?? (node.name as Node).name);
        for (const one of node.attributes as Node[]) {
          const name = one.type === 'JSXAttribute' ? keyOf(one) : null;
          if (name && component) use(`attribute:${name}`, `attribute:${component}.${name}`);
          if (name && server && /^on[A-Z]/.test(name)) use('client:');
          if (component || !name || !PLAIN.has(name)) visit(one, joins || /class/i.test(name ?? ''));
        }
        return visit(node.name as Node, joins);
      }
      case 'CallExpression':
      case 'OptionalCallExpression': {
        const callee = node.callee as Node;
        const name = String((isMember(callee) ? (callee.property as Node) : callee).name);
        if (server && /^use[A-Z]/.test(name)) use('client:');
        if (name === 'require' && isNode((node.arguments as Node[])[0])) imported((node.arguments as Node[])[0], ['default']);
        joined ||= JOINS.test(name);
        break;
      }
      case 'TSTypeReference':
        use(`type:${leftmost(node.typeName as Node)}`);
        break;
      case 'TSInterfaceHeritage':
      case 'TSClassImplements':
        use(`type:${leftmost(node.expression as Node)}`);
        break;
      default:
        if (isMember(node)) {
          const property = node.property as Node;
          const name = node.computed ? stringValue(property) : property.name;
          if (typeof name === 'string') use(`read:${name}`);
        }
    }
    eachChild(node, (child) => visit(child, joined));
  };
  visit(program, false);
}
