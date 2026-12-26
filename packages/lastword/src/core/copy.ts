import { type Node, attributeName, keyName } from './ast.js';
import type { Tree } from './tree.js';

/** What in the code is copy: words a person reads, rather than a class, a link or a key. */

/** Attributes that never hold copy, on any element. A name that is not here may still be a component's own prop. */
export const NON_COPY_ATTRIBUTES = /^(class|className|id|href|src|srcSet|key|type|name|htmlFor|for|style|rel|target|role|method|action|lang|dir|viewBox|d|fill|stroke|xmlns|width|height|data-.*|on[A-Z].*)$/;
/** Properties of an object that never hold copy. `name` and `type` may. */
const NON_COPY_KEYS = /^(id|key|slug|href|src|url|className|class|style)$/;
/** The only attributes of an element of the page whose words are read by a person, or to them. */
export const COPY_ATTRIBUTES = /^(title|alt|placeholder|label|summary|abbr|content|aria-(label|description|roledescription|valuetext|placeholder))$/;
/** Props of a component whose names alone say that they are copy: `label`, `emptyText`, `confirmLabel`. */
export const COPY_PROPS = /^(?!aria)(label|title|subtitle|heading|subheading|header|caption|description|text|body|content|placeholder|tooltip|message|hint|legend|summary|children|\w+(Label|Title|Heading|Header|Caption|Description|Text|Placeholder|Tooltip|Message|Hint))$/;

/** Whether a string that an element was seen to show may be written over: one under a name such as `href` is more than words. */
export function isCopy(tree: Tree, node: Node): boolean {
  const link = tree.up.get(node);
  if (link?.parent.type === 'JSXAttribute') return !NON_COPY_ATTRIBUTES.test(attributeName(link.parent));
  if (link?.parent.type === 'ObjectProperty' && link.key === 'value') return !NON_COPY_KEYS.test(keyName(link.parent) ?? '');
  return true;
}

/** Whether a string that only a search found sits where copy does, and not where code compares it or hands it on. */
export function holdsCopy(parent: Node | null, key: string | null): boolean {
  switch (parent?.type) {
    case 'JSXAttribute':
    case 'JSXExpressionContainer':
    case 'ArrayExpression':
    case 'ReturnStatement':
      return true;
    case 'ObjectProperty':
    case 'ClassProperty':
      return key === 'value';
    case 'VariableDeclarator':
      return key === 'init';
    case 'ArrowFunctionExpression':
      return key === 'body';
    case 'ConditionalExpression':
      return key === 'consequent' || key === 'alternate';
    case 'LogicalExpression':
    case 'AssignmentPattern':
      return key === 'right';
    default:
      return false;
  }
}
