import { type Node, FUNCTIONS, WRAPPERS, eachChild, isHost, isMapCall, isNode, nameOf, within } from './ast.js';

/** A parsed file, with what tracing needs to know about its nodes. */
export interface Tree {
  file: string;
  program: Node;
  /** Each node's parent, and the key of the parent it sits under. */
  up: Map<Node, { parent: Node; key: string }>;
  /** JSX elements by the `line:column` of their opening `<`, as stamps name them. */
  elements: Map<string, Node>;
  /** Identifiers that use a name in code that runs: not where a name is declared, not in a type. */
  uses: Map<string, Node[]>;
  /** What each scope declares, worked out the first time a name is looked up in it. */
  scopes: Map<Node, Map<string, Binding[]>>;
  /** Names a type is made from (`typeof name`): what they hold is a type that other code is checked against. */
  types: Set<string>;
  /** Whether the file uses React's fragment as a value (`as={Fragment}`) or renames it: a component's element may then have no stamp. */
  fragment: boolean;
  /** Whether the file has a namespace or a module block, whose names this does not keep apart from the file's own. */
  namespaces: boolean;
  /** Whether the file uses `eval`, whose code can read and change any name in scope by its words alone. */
  evaluates: boolean;
  /** Whether the file may read the props of an element it is handed: it names `Children`, `cloneElement` or `.props`. */
  readsElements: boolean;
}

/** One declaration of a name. */
export interface Binding {
  id: Node;
  kind: 'const' | 'let' | 'var' | 'param' | 'function' | 'import' | 'other';
  /** A variable's declarator. */
  declarator?: Node;
  /** The declaration that holds a variable, or the import that brings a name in. */
  declaration?: Node;
  /** The function a parameter belongs to, or the one a `function` declares. */
  fn?: Node;
  /** An import's specifier. */
  specifier?: Node;
}

const SCOPES = new Set([...FUNCTIONS, 'Program', 'BlockStatement', 'StaticBlock', 'SwitchStatement', 'ForStatement', 'ForInStatement', 'ForOfStatement', 'CatchClause', 'ClassExpression']);
export const TYPE_KEYS = new Set(['typeAnnotation', 'typeParameters', 'typeArguments', 'returnType', 'superTypeArguments', 'implements']);
const TYPE_NODES = new Set(['TSTypeAliasDeclaration', 'TSInterfaceDeclaration', 'TSDeclareFunction', 'TSDeclareMethod']);

// ---- Where a node stands ----

/** The element an attribute is written on. */
export function elementOfAttribute(tree: Tree, attribute: Node): Node | undefined {
  const opening = tree.up.get(attribute)?.parent;
  return opening && tree.up.get(opening)?.parent;
}

/** The node that holds an expression, past parentheses and types. */
export function outside(tree: Tree, node: Node): Node {
  let inner = node;
  for (let link = tree.up.get(inner); link && WRAPPERS.has(link.parent.type); link = tree.up.get(inner)) inner = link.parent;
  return inner;
}

/** The value passes on to what holds it: ask there. */
export const UP = Symbol('up');

/** Asks each place an expression's value reaches what is done with it there, from the nearest out, until one answers. */
export function climb<T>(tree: Tree, start: Node, answer: (parent: Node, key: string) => T | typeof UP): T | null {
  for (let link = tree.up.get(outside(tree, start)); link; link = tree.up.get(outside(tree, link.parent))) {
    const found = answer(link.parent, link.key);
    if (found !== UP) return found;
  }
  return null;
}

/** Whether an expression is called, made with `new` or tags a template: what it was read from is handed to it as `this`. */
export function isCalled(tree: Tree, node: Node): boolean {
  const link = tree.up.get(outside(tree, node));
  if (!link) return false;
  const { parent, key } = link;
  if (parent.type === 'TaggedTemplateExpression') return key === 'tag';
  return (parent.type === 'CallExpression' || parent.type === 'OptionalCallExpression' || parent.type === 'NewExpression') && key === 'callee';
}

/** The call of `list.map(…)` a function is the callback of, or null. */
export function mapCallOf(tree: Tree, fn: Node): Node | null {
  const link = tree.up.get(fn);
  return link?.key === 'arguments' && isMapCall(link.parent) && (link.parent.arguments as Node[])[0] === fn ? link.parent : null;
}

/** Whether code inside a function reads its `arguments`, which hold every argument it was called with. */
export function readsArguments(tree: Tree, fn: Node): boolean {
  return (tree.uses.get('arguments') ?? []).some((use) => within(use, fn));
}

// ---- Indexing a file ----

export function treeOf(program: Node, file: string): Tree {
  const tree: Tree = {
    file,
    program,
    up: new Map(),
    elements: new Map(),
    uses: new Map(),
    scopes: new Map(),
    types: new Set(),
    fragment: false,
    namespaces: false,
    evaluates: false,
    readsElements: false,
  };
  const declared = new Set<Node>();
  const step = (node: Node, parent: Node | null, key: string, inType: boolean): void => {
    if (parent) tree.up.set(node, { parent, key });
    const typeOnly = inType || TYPE_NODES.has(node.type);
    for (const id of declaredBy(node)) declared.add(id);
    if (node.type === 'TSTypeQuery') {
      let name = node.exprName as Node;
      while (name.type === 'TSQualifiedName') name = name.left as Node;
      if (name.type === 'Identifier') tree.types.add(name.name as string);
    } else if (node.type === 'TSModuleBlock') {
      tree.namespaces = true;
    } else if (node.type === 'Identifier' && node.name === 'Fragment' && !(parent?.type === 'ImportSpecifier' && (parent.local as Node).name === 'Fragment')) {
      tree.fragment = true;
    } else if (node.type === 'Identifier' && (node.name === 'Children' || node.name === 'cloneElement' || (node.name === 'props' && key === 'property'))) {
      tree.readsElements = true;
    }
    if (node.type === 'JSXElement') {
      const { line, column } = (node.openingElement as Node).loc.start;
      tree.elements.set(`${line}:${column + 1}`, node);
    } else if (node.type === 'Identifier' && !typeOnly && !declared.has(node) && parent && usesName(parent, key)) {
      const list = tree.uses.get(node.name as string) ?? [];
      list.push(node);
      tree.uses.set(node.name as string, list);
    }
    eachChild(node, (child, childKey) => step(child, node, childKey, typeOnly || TYPE_KEYS.has(childKey)));
  };
  step(program, null, '', false);
  tree.evaluates = tree.uses.has('eval');
  return tree;
}

/** The identifiers a node declares. */
function declaredBy(node: Node): Node[] {
  switch (node.type) {
    case 'VariableDeclarator':
      return patternIds(node.id as Node);
    case 'CatchClause':
      return node.param ? patternIds(node.param as Node) : [];
    case 'ImportSpecifier':
    case 'ImportDefaultSpecifier':
    case 'ImportNamespaceSpecifier':
      return [node.local as Node];
    case 'ClassDeclaration':
    case 'ClassExpression':
    case 'TSEnumDeclaration':
    case 'TSModuleDeclaration':
    case 'TSImportEqualsDeclaration':
      return node.id && (node.id as Node).type === 'Identifier' ? [node.id as Node] : [];
    default:
      if (!FUNCTIONS.has(node.type)) return [];
      return [...(node.id ? [node.id as Node] : []), ...(node.params as Node[]).flatMap(patternIds)];
  }
}

/** The names a pattern gives, such as `{ a, b: [c] }`. */
export function patternIds(pattern: Node): Node[] {
  switch (pattern.type) {
    case 'Identifier':
      return [pattern];
    case 'ObjectPattern':
      return (pattern.properties as Node[]).flatMap((one) => patternIds((one.type === 'RestElement' ? one.argument : one.value) as Node));
    case 'ArrayPattern':
      return (pattern.elements as (Node | null)[]).flatMap((one) => (one ? patternIds(one) : []));
    case 'AssignmentPattern':
      return patternIds(pattern.left as Node);
    case 'RestElement':
      return patternIds(pattern.argument as Node);
    case 'TSParameterProperty':
      return patternIds(pattern.parameter as Node);
    default:
      return [];
  }
}

/** Whether an identifier at this place stands for a name in scope, rather than for a property or a label. */
function usesName(parent: Node, key: string): boolean {
  switch (parent.type) {
    case 'MemberExpression':
    case 'OptionalMemberExpression':
      return key !== 'property' || !!parent.computed;
    case 'ObjectProperty':
    case 'ObjectMethod':
    case 'ClassProperty':
    case 'ClassMethod':
    case 'ClassPrivateProperty':
    case 'ClassAccessorProperty':
      return key !== 'key' || !!parent.computed;
    case 'ExportSpecifier':
      return key === 'local';
    case 'ImportSpecifier':
    case 'ImportDefaultSpecifier':
    case 'ImportNamespaceSpecifier':
    case 'LabeledStatement':
    case 'BreakStatement':
    case 'ContinueStatement':
    case 'ExportNamespaceSpecifier':
    case 'ExportDefaultSpecifier':
    case 'MetaProperty':
    case 'TSEnumMember':
      return false;
    default:
      return true;
  }
}

// ---- Names and where they are declared ----

/** The declaration a name refers to at a place in the code, or null when there is none or more than one. */
export function bindingOf(tree: Tree, name: string, from: Node): Binding | null {
  for (let node: Node | undefined = from; node; node = tree.up.get(node)?.parent) {
    if (node === from || !SCOPES.has(node.type)) continue;
    const found = scopeOf(tree, node).get(name);
    if (found) return found.length === 1 ? found[0] : null;
  }
  return null;
}

/** The names that code in the file uses where nothing in the file declares them: what the browser gives, or a name whose import is gone. */
export function undeclared(tree: Tree): Set<string> {
  const names = new Set<string>();
  const use = (name: string, node: Node): void => {
    if (!names.has(name) && !bindingOf(tree, name, node)) names.add(name);
  };
  for (const [name, nodes] of tree.uses) for (const node of nodes) use(name, node);
  for (const element of tree.elements.values()) {
    let name = nameOf(element);
    while (name.type === 'JSXMemberExpression') name = name.object as Node;
    if (name.type === 'JSXIdentifier' && !isHost(name)) use(name.name as string, name);
  }
  return names;
}

/** The names a scope declares, each with every declaration of it there. */
function scopeOf(tree: Tree, scope: Node): Map<string, Binding[]> {
  const cached = tree.scopes.get(scope);
  if (cached) return cached;
  const names = new Map<string, Binding[]>();
  const add = (id: Node, binding: Omit<Binding, 'id'>): void => {
    const list = names.get(id.name as string) ?? [];
    list.push({ id, ...binding });
    names.set(id.name as string, list);
  };
  const declare = (statement: Node): void => {
    switch (statement.type) {
      case 'VariableDeclaration': {
        const kind = statement.kind === 'const' || statement.kind === 'let' || statement.kind === 'var' ? statement.kind : 'other';
        for (const declarator of statement.declarations as Node[]) {
          for (const id of patternIds(declarator.id as Node)) add(id, { kind, declarator, declaration: statement });
        }
        break;
      }
      case 'FunctionDeclaration':
        if (statement.id) add(statement.id as Node, { kind: 'function', fn: statement });
        break;
      case 'ImportDeclaration':
        for (const specifier of statement.specifiers as Node[]) add(specifier.local as Node, { kind: 'import', specifier, declaration: statement });
        break;
      case 'ExportNamedDeclaration':
      case 'ExportDefaultDeclaration':
        if (isNode(statement.declaration)) declare(statement.declaration);
        break;
      default:
        for (const id of declaredBy(statement)) add(id, { kind: 'other' });
    }
  };
  // `var` belongs to the whole function, wherever in it it stands.
  const hoisted = (body: Node): void => {
    const visit = (node: Node, top: boolean): void => {
      if (FUNCTIONS.has(node.type)) return;
      if (node.type === 'VariableDeclaration' && node.kind === 'var' && !top) declare(node);
      eachChild(node, (child) => visit(child, false));
    };
    for (const statement of (body.type === 'BlockStatement' || body.type === 'Program' ? body.body : []) as Node[]) visit(statement, true);
  };
  switch (scope.type) {
    case 'Program':
      (scope.body as Node[]).forEach(declare);
      hoisted(scope);
      break;
    case 'BlockStatement':
    case 'StaticBlock':
      (scope.body as Node[]).forEach(declare);
      break;
    case 'SwitchStatement':
      for (const branch of scope.cases as Node[]) (branch.consequent as Node[]).forEach(declare);
      break;
    case 'ForStatement':
      if (isNode(scope.init)) declare(scope.init);
      break;
    case 'ForInStatement':
    case 'ForOfStatement':
      declare(scope.left as Node);
      break;
    case 'CatchClause':
    case 'ClassExpression':
      for (const id of declaredBy(scope)) add(id, { kind: 'other' });
      break;
    default:
      for (const param of scope.params as Node[]) for (const id of patternIds(param)) add(id, { kind: 'param', fn: scope });
      if (scope.type === 'FunctionExpression' && scope.id) add(scope.id as Node, { kind: 'other' });
      hoisted(scope.body as Node);
  }
  tree.scopes.set(scope, names);
  return names;
}

/** Every place that uses a declared name. */
export function usesOf(tree: Tree, binding: Binding): Node[] {
  return (tree.uses.get(binding.id.name as string) ?? []).filter((use) => bindingOf(tree, binding.id.name as string, use) === binding);
}

/** Whether a declaration is the one of this function. */
export function declares(binding: Binding, fn: Node): boolean {
  return (binding.kind === 'function' && binding.fn === fn) || (binding.kind === 'const' && binding.declarator?.init === fn);
}

/** Whether a name, or a property read from it, is given a new value at this place. */
export function writes(tree: Tree, node: Node): boolean {
  const link = tree.up.get(node);
  if (!link) return false;
  const { parent, key } = link;
  switch (parent.type) {
    case 'AssignmentExpression':
    case 'ForInStatement':
    case 'ForOfStatement':
    case 'AssignmentPattern':
      return key === 'left';
    case 'UpdateExpression':
    case 'ArrayPattern':
    case 'RestElement':
      return true;
    case 'UnaryExpression':
      return parent.operator === 'delete';
    case 'ObjectProperty':
      return key === 'value' && tree.up.get(parent)?.parent.type === 'ObjectPattern';
    default:
      return false;
  }
}
