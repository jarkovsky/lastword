import MagicString from 'magic-string';
import { type Node, parseSource, someNode, walk } from './ast.js';
import { moduleName } from './tree.js';

/** The attribute that carries an element's source location: `file:line:column`. */
export const STAMP_ATTR = 'data-lw';

/** Elements that never hold editable text, so a stamp on them would only add noise. */
const UNSTAMPED_TAGS = new Set([
  'html', 'head', 'meta', 'link', 'script', 'style', 'base', 'noscript', 'template',
  'br', 'hr', 'wbr', 'img', 'input', 'source', 'track', 'area', 'embed', 'col', 'param',
  'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse', 'stop', 'use',
  'defs', 'clipPath', 'mask', 'linearGradient', 'radialGradient',
]);

export interface StampResult {
  code: string;
  map: ReturnType<MagicString['generateMap']>;
}

export interface StampOptions {
  /** Path stored in the stamp. Use a path relative to the project root, with forward slashes. */
  file: string;
  /**
   * Called for the outermost `<body>` element of the file, if it has one.
   * The returned source text is inserted as the body's first child.
   */
  bodyInsert?: () => string | null;
}

/** Components that reject or ignore extra props. */
const UNSTAMPED_COMPONENTS = new Set([
  'Fragment', 'Suspense', 'StrictMode', 'Profiler', 'Activity', 'ViewTransition', 'Provider', 'Consumer',
]);

/** Returns the dotted name of an element, or null when it should not be stamped. */
export function stampableName(name: Node): string | null {
  if (name.type === 'JSXIdentifier') {
    const tag = name.name as string;
    if (/^[a-z]/.test(tag)) return UNSTAMPED_TAGS.has(tag) ? null : tag;
    return UNSTAMPED_COMPONENTS.has(tag) ? null : tag;
  }
  if (name.type === 'JSXMemberExpression') {
    const property = (name.property as Node).name as string;
    if (UNSTAMPED_COMPONENTS.has(property)) return null;
    const object = stampableName(name.object as Node) ?? ((name.object as Node).name as string | undefined);
    return object ? `${object}.${property}` : null;
  }
  return null;
}

/** Whether a piece of code names React's fragment, as itself or through something of the file that does. */
function mentionsFragment(node: Node, viaFragment: Set<string>): boolean {
  return someNode(node, (inner) => inner.type === 'Identifier' && (inner.name === 'Fragment' || viaFragment.has(inner.name as string)));
}

/**
 * Adds `data-lw="file:line:column"` to every JSX element, so that a rendered
 * text can be traced back to the place in source that wrote it.
 *
 * Host elements carry the stamp into the DOM. Components carry it as a prop,
 * which the editor reads from React to find the call site a text was passed from.
 * Returns null when there is nothing to stamp or the file does not parse.
 */
export function stampSource(code: string, options: StampOptions): StampResult | null {
  if (!code.includes('<')) return null;
  const program = parseSource(code, options.file);
  if (!program) return null;

  const out = new MagicString(code);
  let stamped = false;
  let bodyDone = false;

  // A component that is told to render a fragment (`as={Fragment}`, `options={{ wrapper: Fragment }}`)
  // hands the props it does not know on to it, and React refuses any prop on a fragment.
  // The options may be written apart from the element, so what they are kept in counts as well,
  // and so does a name that may stand for the fragment itself (`const Tag = bare ? Fragment : 'div'`).
  // A function that mentions it is a component of its own, and takes a stamp like any other.
  const namesFragment = code.includes('Fragment');
  const viaFragment = new Set<string>();
  if (namesFragment) {
    walk(program, (node) => {
      if (node.type === 'ImportSpecifier' && moduleName(node.imported as Node) === 'Fragment') viaFragment.add((node.local as Node).name as string);
      if (node.type !== 'VariableDeclarator' || !node.init) return;
      const id = node.id as Node;
      const init = node.init as Node;
      if (id.type !== 'Identifier' || /Function|Class/.test(init.type)) return;
      if (mentionsFragment(init, viaFragment)) viaFragment.add(id.name as string);
    });
  }
  const rendersFragment = (attributes: Node[]): boolean =>
    namesFragment &&
    attributes.some((attr) => {
      const value = attr.type === 'JSXAttribute' ? (attr.value as Node | null) : null;
      return value?.type === 'JSXExpressionContainer' && mentionsFragment(value.expression as Node, viaFragment);
    });

  walk(program, (node) => {
    if (node.type !== 'JSXOpeningElement') return;
    const name = node.name as Node;
    const tag = name.type === 'JSXIdentifier' ? (name.name as string) : '';

    if (tag === 'body' && options.bodyInsert && !bodyDone && !node.selfClosing) {
      bodyDone = true;
      const insert = options.bodyInsert();
      if (insert) out.appendRight(node.end, insert);
    }

    if (!stampableName(name)) return;
    const attributes = node.attributes as Node[];
    const alreadyStamped = attributes.some(
      (attr) => attr.type === 'JSXAttribute' && (attr.name as Node).name === STAMP_ATTR,
    );
    if (alreadyStamped) return;
    if (!/^[a-z]/.test(tag) && (viaFragment.has(tag) || rendersFragment(attributes))) return;

    const { line, column } = node.loc.start;
    // With type arguments (`<Select<Option> ...>`) the attribute has to follow them.
    const typeArguments = node.typeArguments as Node | undefined;
    const insertAt = typeArguments?.end ?? name.end;
    out.appendLeft(insertAt, ` ${STAMP_ATTR}="${options.file}:${line}:${column + 1}"`);
    stamped = true;
  });

  if (!stamped && !bodyDone) return null;
  // A place in the map for each word, not each character: it is several times smaller, and the next plugin has to read it.
  return { code: out.toString(), map: out.generateMap({ hires: 'boundary', source: options.file, includeContent: true }) };
}

export interface Stamp {
  file: string;
  line: number;
  column: number;
}

export function parseStamp(value: string): Stamp | null {
  const match = /^(.*):(\d+):(\d+)$/.exec(value);
  if (!match) return null;
  return { file: match[1], line: Number(match[2]), column: Number(match[3]) };
}
