import {
  type Node,
  FUNCTIONS,
  WRAPPERS,
  attributeName,
  fragmentElement,
  hostElement,
  isMember,
  keyName,
  nameOf,
  readName,
  someNode,
  within,
} from './ast.js';
import { type Files, componentName, componentOf } from './components.js';
import { stampableName } from './stamp.js';
import { type Tree, UP, bindingOf, climb, declares, elementOfAttribute, mapCallOf, readsArguments, usesOf } from './tree.js';
import { reassigned } from './uses.js';

/** Who else may render an element, or read it before React does. */

/** What an element passes through, unread, on its way into the element, fragment or condition that holds it. */
const CARRIERS = new Set(['JSXFragment', 'JSXExpressionContainer', 'LogicalExpression', ...WRAPPERS]);

/** Whether a component names itself: an element of it may then be rendered by another of it. */
export function rendersItself(tree: Tree, fn: Node): boolean {
  const name = componentName(tree, fn);
  if (!name) return false;
  return someNode(fn, (node) => (node.type === 'Identifier' || node.type === 'JSXIdentifier') && node.name === name && node !== fn.id);
}

/** Whether an element is certain to carry a stamp: a component's may have none in a file that hands React's fragment to one. */
export function stamped(tree: Tree, element: Node): boolean {
  return stampableName(nameOf(element)) !== null && (hostElement(element) || !tree.fragment);
}

/** Whether a component has an element of another that may render without a stamp, so that the page would not name it. */
export function mayGoUnstamped(tree: Tree, fn: Node): boolean {
  return someNode(fn.body as Node, (node) => node.type === 'JSXElement' && !hostElement(node) && !fragmentElement(node) && !stamped(tree, node));
}

/** Whether a node is the `children` attribute of an element of the page, which React renders between its tags. */
export function isChildrenAttribute(tree: Tree, node: Node): boolean {
  if (node.type !== 'JSXAttribute' || (node.name as Node).name !== 'children') return false;
  const element = elementOfAttribute(tree, node);
  return element?.type === 'JSXElement' && hostElement(element);
}

/** Whether what a component puts at this place would show on the page below `here` with no stamp between. */
export function aroundHere(tree: Tree, node: Node, fn: Node, here: Node): boolean {
  for (let link = tree.up.get(node); link && link.parent !== fn; link = tree.up.get(link.parent)) {
    const element = link.parent;
    if (element.type !== 'JSXElement' || stampableName(nameOf(element)) === null) continue;
    return hostElement(element) && within(here, element);
  }
  return true;
}

/** Whether code other than React may read an element's props: it could compare them, or render a copy with others under the same stamp. */
export function handedOn(files: Files, tree: Tree, element: Node, inside = new Set<Node>()): boolean {
  for (let node = element; ; ) {
    const link = tree.up.get(node);
    // Nothing above it is seen to render it.
    if (!link) return true;
    const { parent, key } = link;
    if (parent.type === 'JSXElement') {
      if (key !== 'children') return true;
      if (!hostElement(parent) && !fragmentElement(parent) && !onlyRenders(files, tree, parent, 'children', inside)) return true;
    } else if (parent.type === 'JSXAttribute') {
      const holder = elementOfAttribute(tree, parent);
      const name = attributeName(parent);
      if (!holder || holder.type !== 'JSXElement' || hostElement(holder) || !name || !onlyRenders(files, tree, holder, name, inside)) return true;
      node = holder;
      continue;
    } else if (parent.type === 'ConditionalExpression') {
      // An element as a condition is not rendered, and it is not known what else is done with it.
      if (key === 'test') return true;
    } else if (parent.type === 'ArrowFunctionExpression' || parent.type === 'ReturnStatement') {
      if (parent.type === 'ArrowFunctionExpression' && key !== 'body') return true;
      let fn: Node | undefined = parent;
      while (fn && !FUNCTIONS.has(fn.type)) fn = tree.up.get(fn)?.parent;
      if (!fn || !tree.up.get(fn)) return true;
      // A callback of `map` returns into its list. Any `.map` is taken for a list's.
      const call = mapCallOf(tree, fn);
      if (call) {
        node = call;
        continue;
      }
      // What a component returns goes to React; a function that is called returns it to its caller.
      return !onlyNamed(tree, fn);
    } else if (!CARRIERS.has(parent.type)) {
      // Kept in a name, handed to a function, put in an object or a list: read wherever it goes.
      return true;
    }
    node = parent;
  }
}

/** Whether a component is seen to only render what it is handed in a prop. `inside` holds those being looked at: one met again goes round in a circle. */
function onlyRenders(files: Files, tree: Tree, holder: Node, prop: string, inside: Set<Node>): boolean {
  const found = componentOf(files, tree, nameOf(holder));
  if (!found || inside.has(found.fn)) return false;
  const { tree: home, fn } = found;
  // Its file may read an element's props, or its name may stand for another component at run time.
  if (home.readsElements || home.namespaces || home.evaluates || reassigned(home, fn)) return false;
  const uses = usesOfProp(home, fn, prop);
  inside.add(fn);
  try {
    // The element it is put in may be handed in turn to a component that reads it, one further away.
    return !!uses?.every((use) => {
      const into = renderedInto(home, use);
      return into === 'tested' || (into !== null && !handedOn(files, home, into, inside));
    });
  } finally {
    inside.delete(fn);
  }
}

/** Every place a component uses one of its props, or null when it may read the prop in a way that does not name it. */
function usesOfProp(tree: Tree, fn: Node, prop: string): Node[] | null {
  const params = fn.params as Node[];
  if (readsArguments(tree, fn) || params.length > 1) return null;
  if (!params.length) return [];
  const [first] = params;
  const usesOfName = (name: Node): Node[] | null => {
    const binding = name.type === 'Identifier' ? bindingOf(tree, name.name as string, name) : null;
    return binding && usesOf(tree, binding);
  };
  if (first.type === 'ObjectPattern') {
    const properties = first.properties as Node[];
    // A rest (`...props`) or a computed key may take the prop under another name.
    if (properties.some((one) => one.type !== 'ObjectProperty' || keyName(one) === null)) return null;
    const property = properties.find((one) => keyName(one) === prop);
    // Taken with a default, or taken apart (`{ children: { props } }`), it is no name to follow.
    return property ? usesOfName(property.value as Node) : [];
  }
  const reads = usesOfName(first)?.map((use) => tree.up.get(use));
  // The props handed on whole, or read by a name the code does not say.
  if (!reads || reads.some((link) => link?.key !== 'object' || !isMember(link.parent) || readName(link.parent) === null)) return null;
  return reads.map((link) => link!.parent).filter((member) => readName(member) === prop);
}

/** The element of the page or the fragment an expression is put straight into, `tested` when it is only tested, or null when it goes anywhere else. */
function renderedInto(tree: Tree, start: Node): Node | 'tested' | null {
  return climb<Node | 'tested' | null>(tree, start, (parent, key) => {
    switch (parent.type) {
      case 'IfStatement':
        return key === 'test' ? 'tested' : null;
      case 'ConditionalExpression':
        return key === 'test' ? 'tested' : UP;
      case 'LogicalExpression':
        return UP;
      case 'UnaryExpression':
        return parent.operator === '!' ? 'tested' : null;
      case 'JSXExpressionContainer': {
        const holder = tree.up.get(parent);
        if (holder?.key !== 'children') return null;
        return holder.parent.type === 'JSXFragment' || hostElement(holder.parent) || fragmentElement(holder.parent) ? holder.parent : null;
      }
      default:
        return null;
    }
  });
}

/** Whether a component is only named in elements or exported, and never called in its file. What imports it is taken to render it. */
function onlyNamed(tree: Tree, fn: Node): boolean {
  const link = tree.up.get(fn)!;
  if (link.parent.type === 'ExportDefaultDeclaration') return true;
  const declaration = fn.type === 'FunctionDeclaration';
  const id = declaration ? (fn.id as Node | null) : link.parent.type === 'VariableDeclarator' && link.key === 'init' ? (link.parent.id as Node) : null;
  const binding = id?.type === 'Identifier' ? bindingOf(tree, id.name as string, declaration ? fn : id) : null;
  if (!binding || !declares(binding, fn)) return false;
  return usesOf(tree, binding).every((use) => /^Export(Specifier|DefaultDeclaration)$/.test(tree.up.get(use)?.parent.type ?? ''));
}
