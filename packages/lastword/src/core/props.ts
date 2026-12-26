import type { SourceRange } from '../shared/protocol.js';
import { type Node, attributeName, normalizeText, rangeOf, stringValue } from './ast.js';
import { COPY_PROPS } from './copy.js';
import { stamped } from './rendering.js';
import type { Tree } from './tree.js';

/** The one fixed prop of a component's element that can be this text, or null when anything else it is handed could be. */
export function propShown(tree: Tree, element: Node, wanted: string): { name: string; range: SourceRange } | null {
  if ((element.children as Node[]).some((child) => mayBringText(tree, child))) return null;
  let shown: { name: string; range: SourceRange } | null = null;
  for (const attribute of (element.openingElement as Node).attributes as Node[]) {
    // A spread may hand it any prop, with these words.
    if (attribute.type !== 'JSXAttribute') return null;
    const name = attributeName(attribute);
    const written = attribute.value as Node | null;
    const value = written?.type === 'JSXExpressionContainer' ? (written.expression as Node) : written;
    const words = value ? stringValue(value) : null;
    if (words === null) {
      // A value that is not written out, under a name that is shown as words, may be these words.
      if (value && COPY_PROPS.test(name)) return null;
      continue;
    }
    // React keeps `key` for itself.
    if (name === 'key' || normalizeText(words) !== wanted) continue;
    // Under another name it is a value the component compares or keeps; given twice, either may be the one shown.
    if (shown || !COPY_PROPS.test(name)) return null;
    shown = { name, range: rangeOf(value!, tree.file) };
  }
  return shown;
}

/** Whether what is written between a component's tags may be text the page shows with no other stamp around it. */
function mayBringText(tree: Tree, child: Node): boolean {
  // Words written there were looked at before this.
  if (child.type === 'JSXText') return false;
  if (child.type === 'JSXElement') return !stamped(tree, child);
  if (child.type !== 'JSXExpressionContainer') return true;
  const expression = child.expression as Node;
  return expression.type !== 'JSXEmptyExpression' && stringValue(expression) === null;
}
