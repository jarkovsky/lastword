import { type Node, FUNCTIONS, nameOf, parseStrict, within } from '../core/ast.js';
import { type Files, componentName, componentOf } from '../core/components.js';
import type { ProjectIndex } from '../core/project.js';
import { parseStamp } from '../core/stamp.js';
import { type Tree, bindingOf, treeOf } from '../core/tree.js';
import type { Change, EditTarget, Reach } from '../shared/protocol.js';
import { NOT_THE_SOURCE } from './direct.js';
import { fromRoot } from './paths.js';
import { readings, standsAt } from './replace.js';

/** A component by the file and the name it is declared under. */
interface Component {
  file: string;
  name: string;
}

/** A place where a component is put to use. */
interface Use {
  tree: Tree;
  stamp: string;
  element: Node;
}

/**
 * Which components a version changes that are also used away from the element it was asked for, and in how many places.
 * `textOf` gives a file as it is without any version. Only what is certain is said: a component that is wrapped in a call,
 * as in `memo(…)`, is not followed.
 */
export function reachOf(index: ProjectIndex, changes: Change[], { parent, callers }: EditTarget, textOf: (file: string) => string | null | undefined): Reach[] {
  index.refresh();
  const trees = new Map<string, Tree | null>();
  const tree = (file: string): Tree | null => {
    const text = textOf(file);
    if (text === undefined) return index.tree(file);
    if (!trees.has(file)) trees.set(file, parsedAs(text, file));
    return trees.get(file)!;
  };
  const files: Files = { tree, has: (file) => index.has(file), aliases: () => index.aliases() };

  const stamp = parseStamp(parent ?? '');
  const own = stamp && { file: stamp.file, node: tree(stamp.file)?.elements.get(`${stamp.line}:${stamp.column}`) };
  const path = new Set(callers);
  const holdsIt = (file: string, node: Node): boolean => !!own?.node && own.file === file && within(own.node, node);

  const known = new Map<string, Use[]>();
  /** Where a component is put to use, but in a test or a story. */
  const usesOf = ({ file, name }: Component): Use[] => {
    const key = keyOf({ file, name });
    if (!known.has(key)) {
      const uses = index.using(name).flatMap((user) => {
        const used = NOT_THE_SOURCE.test(user) ? null : tree(user);
        return [...(used?.elements ?? [])].flatMap(([place, element]): Use[] => {
          const written = nameOf(element);
          if (written.name !== name) return [];
          const found = componentOf(files, used!, written);
          // One that comes by way of an index file is not found, and is taken for this one by its name.
          const same = found ? found.tree.file === file && componentName(found.tree, found.fn) === name : bindingOf(used!, name, written)?.kind === 'import';
          return same ? [{ tree: used!, stamp: `${user}:${place}`, element }] : [];
        });
      });
      known.set(key, uses);
    }
    return known.get(key)!;
  };

  /** Whether a use is on the way to the element, or in it, or in a component that is used nowhere else. */
  const near = (use: Use, asked: string[]): boolean => {
    if (path.has(use.stamp) || (own?.node && own.file === use.tree.file && within(use.element, own.node))) return true;
    const around = componentsOf(use.tree).find(([fn]) => within(use.element, fn));
    const component = around && { file: use.tree.file, name: around[1] };
    if (!component || holdsIt(component.file, around[0]) || asked.includes(keyOf(component))) return false;
    const uses = usesOf(component);
    return uses.length > 0 && uses.every((one) => !path.has(one.stamp) && near(one, [...asked, keyOf(component)]));
  };

  const changed = new Map<string, Component & { fn: Node }>();
  for (const change of changes) {
    const file = fromRoot(index.root, change.file);
    const text = file === null ? null : textOf(file);
    const at = text ? tree(file!) : null;
    const start = at && standsAt(readings(text!).at(-1)!.text!, change.from);
    if (!at || start === null) continue;
    const [from, to] = differs(change);
    for (const [fn, name] of componentsOf(at)) if (fn.start <= start + from && fn.end >= start + to) changed.set(keyOf({ file: at.file, name }), { file: at.file, name, fn });
  }
  return [...changed.values()].flatMap((component) => {
    const uses = usesOf(component);
    // The element is in this component, and what the page said of the way to it does not name the use: it is one of them.
    const unnamed = holdsIt(component.file, component.fn) && !uses.some((use) => path.has(use.stamp)) ? 1 : 0;
    const places = uses.filter((use) => !near(use, [keyOf(component)])).length - unnamed;
    return places > 0 ? [{ component: component.name, places }] : [];
  });
}

const keyOf = ({ file, name }: Component): string => `${file} ${name}`;

/** What a file holds, read as an agent reads it, so that the text it names stands at the same place. */
function parsedAs(text: string | null, file: string): Tree | null {
  const program = text ? parseStrict(readings(text).at(-1)!.text!, file) : null;
  return program && treeOf(program, file);
}

/** Which part of the text that a change names is not in what it puts there: an agent names some of what is around it too. */
function differs({ from, to }: Change): [number, number] {
  let start = 0;
  while (start < from.length && from[start] === to[start]) start++;
  let end = 0;
  while (end < from.length - start && end < to.length - start && from.at(-1 - end) === to.at(-1 - end)) end++;
  return [start, from.length - end];
}

/** The components declared at the top of a file, by their functions. */
const componentsOf = (tree: Tree): [Node, string][] =>
  [...tree.up.keys()].flatMap((node): [Node, string][] => {
    const name = FUNCTIONS.has(node.type) ? componentName(tree, node) : null;
    return name && /^[A-Z]/.test(name) ? [[node, name]] : [];
  });
