import { type Node } from './ast.js';
import type { Binding, Tree } from './tree.js';

/** A name a value was read through. */
export interface Via {
  tree: Tree;
  binding: Binding;
  /** The use of the name that was followed. */
  use: Node;
  /** How the words are reached from what the name holds: property names, and `*` for an item of a list. */
  path: string[];
}

/** Where code is read: in a file, while the element at this place of the chain was rendered. */
export interface Frame {
  tree: Tree;
  at: number;
}

/** What an expression may be, as far as the code says. */
export type Value =
  | { kind: 'text'; node: Node; tree: Tree; via?: Via[] }
  | { kind: 'object' | 'array'; node: Node; frame: Frame; via?: Via[] }
  | { kind: 'props'; element: Node; frame: Frame; via?: Via[] }
  | { kind: 'none'; via?: Via[]; missing?: true }
  | { kind: 'some'; options: Value[] };
export type Text = Extract<Value, { kind: 'text' }>;
/** What a value can put in an element. A nothing that was read through a name counts: what holds it could be given these words. */
export type Leaf = Text | Extract<Value, { kind: 'none' }>;

/** A value that puts no text on the page: nothing, `null`, a boolean. */
export const NONE: Value = { kind: 'none' };
/** A property that is not written. Handed on as a prop it is not nothing: `defaultProps` may fill it. */
export const MISSING: Value = { kind: 'none', missing: true };

export function some(options: (Value | null)[]): Value | null {
  return options.every((option) => option !== null) ? { kind: 'some', options } : null;
}

export function both(a: Leaf[] | null, b: Leaf[] | null): Leaf[] | null {
  return a && b ? [...a, ...b] : null;
}

/** The strings a value can put on the page as text, or null when it could put something else there. */
export function leavesOf(value: Value | null): Leaf[] | null {
  if (value?.kind === 'text') return [value];
  if (value?.kind === 'none') return value.via ? [value] : [];
  return value?.kind === 'some' ? value.options.map(leavesOf).reduce(both, []) : null;
}

export function mayBeMissing(value: Value): boolean {
  return value.kind === 'some' ? value.options.some(mayBeMissing) : value.kind === 'none' && value.missing === true;
}

/** The value, read through these names as well. */
export function through(value: Value, vias: Via[]): Value {
  if (value.kind === 'some') return { kind: 'some', options: value.options.map((option) => through(option, vias)) };
  return { ...value, via: [...(value.via ?? []), ...vias] };
}

/** What is read from a value under a name (`*` for an item of a list), for each name the value was read through. */
export function deeper(value: Value | null, vias: Via[] | undefined, name: string): Value | null {
  if (!value || !vias?.length) return value;
  return through(value, vias.map((via) => ({ ...via, path: [...via.path, name] })));
}
