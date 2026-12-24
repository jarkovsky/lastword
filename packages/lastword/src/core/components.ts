import { posix } from 'node:path';
import { type Node, isNode } from './ast.js';
import { type Binding, type Tree, FUNCTIONS, bindingOf, declares, isHost, moduleName, nameOf } from './tree.js';

/**
 * Which function of the project an element of a component is written with: one declared in the
 * element's file, or one exported by the one file of the project its import names, through a
 * relative path or the `paths` of the project's tsconfig.json. These are lookups: a name that
 * leads anywhere else leads to nothing, and `trace.ts` stops there.
 */

/** How a module name maps to folders of the project: `paths` from its tsconfig.json or jsconfig.json. */
export interface Alias {
  /** Such as `@/*`. */
  pattern: string;
  /** Paths from the project's root, such as `src/*`. */
  targets: string[];
}

/** The project, as tracing reads it. */
export interface Files {
  /** The parsed code of a file of the project, or null when it is no such file or does not parse. */
  tree(file: string): Tree | null;
  /** Whether the project has a source file at this path from its root. */
  has(file: string): boolean;
  aliases(): Alias[];
}

const EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js', '.mts', '.mjs', '.cts', '.cjs'];

/**
 * The name of a component declared at the top of its file, null for an unnamed default
 * export, or undefined for a function that is not such a component.
 */
export function componentName(tree: Tree, fn: Node): string | null | undefined {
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

/** Whether an element is written with the name of this component: declared beside it, or imported from its file. */
export function namesComponent(files: Files, tree: Tree, element: Node, fn: Node, home: Tree): boolean {
  const name = nameOf(element);
  if (name.type !== 'JSXIdentifier' || isHost(name)) return false;
  const binding = bindingOf(tree, name.name as string, name);
  if (!binding) return false;
  if (tree === home && declares(binding, fn)) return true;
  if (binding.kind !== 'import') return false;
  const imported = importOf(files, tree, binding);
  return imported?.file === home.file && exportsAs(home, fn, imported.name);
}

/** The function of a component an element names: declared in its file, or exported by the one project file it imports it from. */
export function componentOf(files: Files, tree: Tree, name: Node): { tree: Tree; fn: Node } | null {
  if (name.type !== 'JSXIdentifier' || isHost(name)) return null;
  const binding = bindingOf(tree, name.name as string, name);
  if (binding?.kind === 'function') return { tree, fn: binding.fn! };
  if (binding?.kind === 'const') {
    const init = binding.declarator?.init as Node | undefined;
    return init && binding.declarator!.id === binding.id && FUNCTIONS.has(init.type) ? { tree, fn: init } : null;
  }
  if (binding?.kind !== 'import') return null;
  const imported = importOf(files, tree, binding);
  const home = imported ? files.tree(imported.file) : null;
  if (!home) return null;
  const found: Node[] = [];
  const consider = (fn: Node): void => {
    if (exportsAs(home, fn, imported!.name)) found.push(fn);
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

/**
 * The file of the project an imported name comes from, and the name that file exports it under:
 * null for a type, for a whole module (`* as`), and for anything that is not one file of the project.
 */
function importOf(files: Files, tree: Tree, binding: Binding): { file: string; name: string } | null {
  const declaration = binding.declaration!;
  const specifier = binding.specifier!;
  if (declaration.importKind === 'type' || specifier.importKind === 'type') return null;
  const name = specifier.type === 'ImportDefaultSpecifier' ? 'default' : specifier.type === 'ImportSpecifier' ? moduleName(specifier.imported as Node) : null;
  if (name === null) return null;
  const file = resolveModule(files, tree.file, (declaration.source as Node).value as string);
  return file ? { file, name } : null;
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

/** The one file of the project an import names, the way a bundler finds it, or null when that is not one file. */
function resolveModule(files: Files, from: string, source: string): string | null {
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
