import { type Node, nameOf, parseStrict, within } from '../core/ast.js';
import { type Files, componentName, componentOf, componentsOf } from '../core/components.js';
import { drawnWith, propsAt, writtenAs } from '../core/drawn.js';
import type { ProjectIndex } from '../core/project.js';
import { parseStamp } from '../core/stamp.js';
import { type Tree, bindingOf, treeOf } from '../core/tree.js';
import type { EditTarget, Reach } from '../shared/protocol.js';
import { type FileChange, carryStamps } from './carry.js';
import { NOT_THE_SOURCE } from './direct.js';
import type { FileTurn } from './record.js';
import { readings } from './replace.js';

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

/** A component that a version changes: as it is, and as the version has it. */
interface Changed extends Component {
  fn: Node;
  /** Whether a place where it is used shows something else with the version. */
  differsAt: (use: Use) => boolean;
}

/**
 * Which components a version changes that are also used away from the element it was asked for, and in how many places
 * it changes them. Only what is certain is said: a component that is wrapped in a call, as in `memo(…)`, is not followed.
 *
 * The project is read a little at a time, so that the hub goes on answering. What may change meanwhile is asked for after
 * that: `target` gives the element, and `textOf` a file, as they are without any version.
 */
export async function reachOf(index: ProjectIndex, turns: FileTurn[], target: () => EditTarget | undefined, textOf: (file: string) => string | null | undefined): Promise<Reach[]> {
  const trees = new Map<string, Tree | null>();
  const tree = (file: string): Tree | null => {
    const turn = turns.find((one) => one.file === file);
    const text = turn ? turn.before : textOf(file);
    if (text === undefined) return index.tree(file);
    if (!trees.has(file)) trees.set(file, parsedAs(text, file));
    return trees.get(file)!;
  };
  const changed = changedBy(turns, tree);
  if (!changed.length) return [];
  await index.warm(changed.map(({ name }) => name));
  const { parent, callers } = target() ?? {};
  if (!callers) return [];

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

  const inside = new Map<string, boolean>();
  /** Whether a component is used in the element only. One that is used by itself, by way of others too, is not. */
  const onlyInside = (component: Component): boolean => {
    const key = keyOf(component);
    if (!inside.has(key)) {
      inside.set(key, false);
      const uses = usesOf(component);
      inside.set(key, uses.length > 0 && uses.every((use) => !path.has(use.stamp) && near(use)));
    }
    return inside.get(key)!;
  };
  /** Whether a use is on the way to the element, or in it, or in a component that is used nowhere else. */
  const near = (use: Use): boolean => {
    if (path.has(use.stamp) || (own?.node && own.file === use.tree.file && within(use.element, own.node))) return true;
    const around = componentsOf(use.tree).find(([fn]) => within(use.element, fn));
    return !!around && !holdsIt(use.tree.file, around[0]) && onlyInside({ file: use.tree.file, name: around[1] });
  };

  return changed.flatMap((component) => {
    inside.clear();
    inside.set(keyOf(component), false);
    const uses = usesOf(component);
    // The element is in this component, and what the page said of the way to it does not name the use: it is one of them.
    const unnamed = holdsIt(component.file, component.fn) && !uses.some((use) => path.has(use.stamp)) ? 1 : 0;
    const places = uses.filter((use) => component.differsAt(use) && !near(use)).length - unnamed;
    return places > 0 ? [{ component: component.name, places }] : [];
  });
}

const keyOf = ({ file, name }: Component): string => `${file} ${name}`;

/** The components whose code a version changes. */
function changedBy(turns: FileTurn[], tree: (file: string) => Tree | null): Changed[] {
  const changes = new Map(turns.map(({ file, before, after }): [string, FileChange] => [file, { file, from: before, to: after }]));
  const later = new Map<string, Tree | null>();
  const after = (file: string): Tree | null => {
    if (!later.has(file)) later.set(file, parsedAs(changes.get(file)!.to, file));
    return later.get(file)!;
  };
  /** The same use with the version in: undefined when it is not certain which that is. */
  const useAfter = (use: Use): Use | undefined => {
    if (!changes.has(use.tree.file)) return use;
    const [stamp] = carryStamps([use.stamp], changes) ?? [];
    const now = after(use.tree.file);
    const place = stamp && parseStamp(stamp);
    const element = place && now?.elements.get(`${place.line}:${place.column}`);
    return element ? { tree: now!, stamp, element } : undefined;
  };

  return turns.flatMap(({ file, before, after: text }) => {
    const [was, is] = [tree(file), after(file)];
    if (!was) return [];
    return componentsOf(was).flatMap(([fn, name]): Changed[] => {
      const [changed] = is ? (componentsOf(is).find(([, one]) => one === name) ?? []) : [];
      const codeOf = (whole: string, node: Node): string => readings(whole).at(-1)!.text!.slice(node.start, node.end);
      if (changed && codeOf(before!, fn) === codeOf(text!, changed)) return [];
      const certain = changed && !/\bdefaultProps\b/.test(before! + text!);
      const kept = new Map<string, boolean>();
      const differsAt = (use: Use): boolean => {
        const now = useAfter(use);
        if (!certain || !now) return true;
        if (now !== use && writtenAs(use.tree, use.element) !== writtenAs(now.tree, now.element)) return true;
        const props = propsAt(use.tree, use.element);
        const key = `${props.spread} ${[...props.given].map(([prop, value]) => `${prop}=${value}`).join()}`;
        if (!kept.has(key)) kept.set(key, drawnWith(was, fn, props) !== drawnWith(is!, changed, props));
        return kept.get(key)!;
      };
      return [{ file, name, fn, differsAt }];
    });
  });
}

/** What a file holds, read as an agent reads it, so that the text it names stands at the same place. */
function parsedAs(text: string | null, file: string): Tree | null {
  const program = text ? parseStrict(readings(text).at(-1)!.text!, file) : null;
  return program && treeOf(program, file);
}
