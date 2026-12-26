import { type Node, FUNCTIONS, attributeName, fragmentElement, hostElement, isMember, readName, tagOf } from './ast.js';
import { COPY_ATTRIBUTES } from './copy.js';
import { type Binding, type Tree, UP, bindingOf, climb, elementOfAttribute, isCalled, outside, readsArguments, usesOf, writes } from './tree.js';
import { type Value, type Via, leavesOf } from './values.js';

/** What else the code does with words, or with what holds them, besides showing them where they were found. */

/** Whether the code does more with the words, through a name they were read by, than show them. */
export function usedOtherwise({ tree, binding, path }: Via, followed: Set<Node>): boolean {
  if (tree.types.has(binding.id.name as string)) return true;
  return usesOf(tree, binding).some((use) => {
    if (followed.has(use)) return false;
    const reached = reach(tree, use, path);
    return reached.other || reached.words.some((words) => !shows(tree, words));
  });
}

/** Whether another use of the name may change what holds the words: the element could then show them from another place. */
export function changedThrough({ tree, binding, path }: Via, followed: Set<Node>): boolean {
  return usesOf(tree, binding).some((use) => !followed.has(use) && reach(tree, use, path).changed);
}

/** Whether every other use of a name leaves its value as it is written. A string cannot be changed; an object can, by whatever it is handed to. */
export function unchanged(tree: Tree, binding: Binding, followed: Node, value: Value): boolean {
  const plain = leavesOf(value) !== null;
  return usesOf(tree, binding).every((use) => use === followed || (plain ? !writes(tree, use) : harmlessRead(tree, use)));
}

/** Whether a use reads a property and no more: no method is called on the value, and nothing read from it is given a new value. */
export function harmlessRead(tree: Tree, use: Node): boolean {
  const link = tree.up.get(use);
  if (!link || link.key !== 'object' || !isMember(link.parent)) return false;
  const call = tree.up.get(link.parent);
  if (call && (call.parent.type === 'CallExpression' || call.parent.type === 'OptionalCallExpression') && call.key === 'callee') return false;
  for (let member = link.parent; ; ) {
    if (writes(tree, member)) return false;
    const above = tree.up.get(member);
    if (!above || above.key !== 'object' || !isMember(above.parent)) return true;
    member = above.parent;
  }
}

/** Whether a `function` is given another value under its name: an element of that name then renders something else. */
export function reassigned(tree: Tree, fn: Node): boolean {
  if (fn.type !== 'FunctionDeclaration' || !fn.id) return false;
  // Looked up from outside the function: a `var` of the same name inside it is another name.
  const self = bindingOf(tree, (fn.id as Node).name as string, fn);
  return !self || usesOf(tree, self).some((use) => writes(tree, use));
}

/** Whether a `map` callback can reach the list itself, and so change any item of it. */
export function reachesList(tree: Tree, callback: Node): boolean {
  const params = callback.params as Node[];
  return params.length > 2 || params.some((param) => param.type === 'RestElement') || readsArguments(tree, callback);
}

/** What a use of a name does with the words at the end of a path, and with what holds them on the way. */
interface Reached {
  /** Each place the words themselves are used. */
  words: Node[];
  /** Whether something that holds them is used otherwise than read. */
  other: boolean;
  /** Whether that use may change it. */
  changed: boolean;
}

function reach(tree: Tree, use: Node, path: string[]): Reached {
  const reached: Reached = { words: [], other: false, changed: false };
  const otherwise = (changed: boolean): void => {
    reached.other = true;
    reached.changed ||= changed;
  };
  const follow = (start: Node, steps: string[]): void => {
    let node = start;
    for (let at = 0; at < steps.length; at++) {
      const step = steps[at];
      node = outside(tree, node);
      const link = tree.up.get(node);
      // Used whole: code it is handed to may do anything with it.
      if (!link || link.key !== 'object' || !isMember(link.parent)) return otherwise(!looksOnly(tree, node));
      const member = link.parent;
      const name = readName(member);
      const another = name !== null && (step === '*' ? !/^\d+$/.test(name) : name !== step);
      // A list given another length, or another item, holds other words.
      if (writes(tree, outside(tree, member)) && (step === '*' || !another)) return otherwise(true);
      if (another || (name === null && isCalled(tree, member))) {
        // A property under another name is something else.
        if (!isCalled(tree, member)) return;
        // A method may read or change what it is called on (`includes`, `push`). Only `map` is known to hand out one item.
        const item = step === '*' && name === 'map' ? mappedItem(tree, tree.up.get(outside(tree, member))!.parent) : null;
        if (item === null) return otherwise(true);
        if (item) for (const one of usesOf(tree, item)) follow(one, steps.slice(at + 1));
        return;
      }
      node = member;
    }
    reached.words.push(node);
  };
  follow(use, path);
  return reached;
}

/** The item a `list.map(…)` call hands its callback: undefined when it takes none, null when it may reach more than that item. */
function mappedItem(tree: Tree, call: Node): Binding | null | undefined {
  const callback = (call.arguments as Node[])[0];
  if (!callback || !FUNCTIONS.has(callback.type) || reachesList(tree, callback)) return null;
  const first = (callback.params as Node[])[0];
  if (!first) return undefined;
  return first.type === 'Identifier' ? bindingOf(tree, first.name as string, first) : null;
}

/** Whether a value is only looked at where it stands: shown, tested, compared or made into a string, and never handed on. */
function looksOnly(tree: Tree, start: Node): boolean {
  const answer = climb(tree, start, (parent, key) => {
    switch (parent.type) {
      case 'ConditionalExpression':
        return key === 'test' || UP;
      case 'LogicalExpression':
        return UP;
      case 'IfStatement':
      case 'WhileStatement':
      case 'DoWhileStatement':
      case 'ForStatement':
      case 'SwitchCase':
        return key === 'test';
      case 'SwitchStatement':
        return key === 'discriminant';
      // The loop is handed the names of its properties, not what they hold.
      case 'ForInStatement':
        return key === 'right';
      case 'BinaryExpression':
      case 'TemplateLiteral':
        return true;
      case 'UnaryExpression':
        return parent.operator !== 'delete';
      case 'JSXExpressionContainer':
        return readByReact(tree, parent);
      default:
        return false;
    }
  });
  return answer ?? false;
}

/** Whether what is put in an element is read by React alone: a component may do anything with it, and a ref is given its element. */
function readByReact(tree: Tree, container: Node): boolean {
  const holder = tree.up.get(container)?.parent;
  if (holder?.type === 'JSXFragment') return true;
  if (holder?.type === 'JSXElement') return hostElement(holder) || fragmentElement(holder);
  if (holder?.type !== 'JSXAttribute' || attributeName(holder) === 'ref') return false;
  const element = elementOfAttribute(tree, holder);
  return element?.type === 'JSXElement' && hostElement(element);
}

/** Whether the words an expression stands for are only shown, or tested for being there. */
function shows(tree: Tree, start: Node): boolean {
  const answer = climb(tree, start, (parent, key) => {
    switch (parent.type) {
      case 'IfStatement':
        return key === 'test';
      case 'ConditionalExpression':
        return key === 'test' || UP;
      case 'LogicalExpression':
      case 'TemplateLiteral':
        return UP;
      case 'BinaryExpression':
        return parent.operator === '+' ? UP : false;
      case 'UnaryExpression':
        return parent.operator === '!';
      case 'JSXExpressionContainer':
        return shownIn(tree, parent);
      default:
        return false;
    }
  });
  return answer ?? false;
}

/** Whether what is put in an element is shown as words: between its tags, or in an attribute that says something. */
function shownIn(tree: Tree, container: Node): boolean {
  const holder = tree.up.get(container)?.parent;
  if (holder?.type === 'JSXFragment') return true;
  // The text of an option or a text area is a value the page sends, and that of a script or a style is code.
  if (holder?.type === 'JSXElement') return hostElement(holder) && !/^(option|textarea|script|style)$/.test(tagOf(holder));
  if (holder?.type !== 'JSXAttribute') return false;
  const name = attributeName(holder);
  // A key only tells React which item is which.
  if (name === 'key') return true;
  const element = elementOfAttribute(tree, holder);
  return element?.type === 'JSXElement' && hostElement(element) && COPY_ATTRIBUTES.test(name);
}
