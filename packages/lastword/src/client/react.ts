import { STAMP_ATTR } from './dom.js';

interface Fiber {
  return: Fiber | null;
  child: Fiber | null;
  sibling: Fiber | null;
  alternate: Fiber | null;
  stateNode: unknown;
  memoizedProps: Record<string, unknown> | null;
  _debugInfo?: { props?: Record<string, unknown> }[] | null;
}

interface FiberRoot {
  current?: Fiber;
}

/** How far up from an element what rendered it is looked for. */
const MOST_UP = 80;

/** What React keeps on a node under a key of its own, which starts with `prefix`. */
function reactKey<T>(node: object, prefix: string): T | null {
  for (const key of Object.keys(node)) {
    if (key.startsWith(prefix)) return (node as Record<string, T>)[key] ?? null;
  }
  return null;
}

const fiberOf = (element: Element): Fiber | null => reactKey<Fiber>(element, '__reactFiber$');

/** Whether React has taken charge of an element. Before that, changing its text breaks hydration. */
export const hasFiber = (element: Element): boolean => fiberOf(element) !== null;

/** Each element of one React root with its fiber on the page now, kept until the end of the task they were read in. */
let drawn: { root: FiberRoot; tree: Fiber; fibers: Map<Element, Fiber> } | null = null;

/**
 * The fiber of an element that is on the page. React keeps two for each element and draws them by turns, so the one the
 * element points to may hold the props, and the places in the code, of the render before. Only the root knows.
 */
function currentFiber(element: Element): Fiber | null {
  const fiber = fiberOf(element);
  // A fiber that was never rendered into again has no other one.
  if (!fiber?.alternate) return fiber;
  if (drawn && drawn.root.current === drawn.tree) {
    const known = drawn.fibers.get(element);
    if (known) return known;
  }
  let container: Fiber | null = null;
  for (let node: Node | null = element; node && !container; node = node.parentNode) container = reactKey<Fiber>(node, '__reactContainer$');
  const root = container?.stateNode as FiberRoot | null | undefined;
  const tree = root?.current;
  if (!root || !tree) return fiber;
  if (drawn?.root !== root || drawn.tree !== tree) {
    // Not kept for a later task: the root has two trees by turns as well, and could point to this one again.
    if (!drawn) queueMicrotask(() => (drawn = null));
    drawn = { root, tree, fibers: fibersIn(tree) };
  }
  return drawn.fibers.get(element) ?? fiber;
}

function fibersIn(tree: Fiber): Map<Element, Fiber> {
  const fibers = new Map<Element, Fiber>();
  const stack = [tree];
  for (let next = stack.pop(); next; next = stack.pop()) {
    if (next.stateNode instanceof Element) fibers.set(next.stateNode, next);
    for (let child = next.child; child; child = child.sibling) stack.push(child);
  }
  return fibers;
}

/**
 * The stamps of an element and of everything that rendered it, nearest first. React knows where each component was put
 * to use; without React the elements around it are the best there is.
 */
export function chainOf(element: Element): string[] {
  const chain: string[] = [];
  const push = (value: unknown): void => {
    if (typeof value === 'string' && value && !chain.includes(value)) chain.push(value);
  };
  let fiber = currentFiber(element);
  for (let up = 0; fiber && up < MOST_UP; up++, fiber = fiber.return) {
    push(fiber.memoizedProps?.[STAMP_ATTR]);
    // Server components have no fiber of their own; React keeps their props here in dev.
    for (const info of [...(fiber._debugInfo ?? [])].reverse()) push(info?.props?.[STAMP_ATTR]);
  }
  if (!chain.length) {
    for (let around: Element | null = element; around; around = around.parentElement) push(around.getAttribute(STAMP_ATTR));
  }
  const own = element.getAttribute(STAMP_ATTR);
  return own && chain[0] !== own ? [own, ...chain] : chain;
}
