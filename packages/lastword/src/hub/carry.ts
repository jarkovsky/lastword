/**
 * Where an element is written after its file changed, from the whole text of the file before and after the change.
 * A note holds the places of its element and of what rendered it (`file:line:column`, as the stamps write them); a
 * change that adds lines above the element, or changes the element itself, moves those places. The hub knows a
 * change whole when its own agent made it (the records of `restore.ts`) or when it wrote the change itself, and then
 * carries each place across, but only when the two texts leave no doubt about where the element went.
 */

import { parseStamp } from '../core/stamp.js';

/** A file as it was and as it is: null for no file. */
export interface FileChange {
  file: string;
  from: string | null;
  to: string | null;
}

/** What may follow `<` in the name of an element, as JSX writes it: `div`, `Card`, `motion.div`, `svg:rect`, `my-element`. */
const NAME = /^<([A-Za-z_$][\w$.:-]*)/;
const NAME_CHAR = /[\w$.:-]/;

/** What a change's two texts are read into, once for every stamp carried across it. */
interface Sides {
  fromStarts: number[];
  toStarts: number[];
  /** The lines found once in each text, in the same order in both (`fixedPoints`). */
  anchors: { from: number; to: number }[];
}

/** The sides of each change, kept while the change is: a write moves every stamp of every note in its files at once. */
const sidesKept = new WeakMap<FileChange, Sides>();

function sidesOf(change: FileChange, from: string, to: string): Sides {
  let sides = sidesKept.get(change);
  if (!sides) {
    const fromStarts = lineStarts(from);
    const toStarts = lineStarts(to);
    sides = { fromStarts, toStarts, anchors: fixedPoints(linesOf(from, fromStarts), linesOf(to, toStarts)) };
    sidesKept.set(change, sides);
  }
  return sides;
}

/**
 * The places of a chain of stamps after the changes, in the same order, or null when one of them in a changed file
 * cannot be carried with certainty: then none is, since a chain that is carried in part could name another element.
 * Stamps of files that did not change come back as they were.
 */
export function carryStamps(stamps: string[], changes: Map<string, FileChange>): string[] | null {
  const carried: string[] = [];
  for (const stamp of stamps) {
    const place = parseStamp(stamp);
    const change = place && changes.get(place.file);
    if (!place || !change || change.from === change.to) {
      carried.push(stamp);
      continue;
    }
    if (change.from === null || change.to === null) return null;
    const sides = sidesOf(change, change.from, change.to);
    const at = offsetOf(change.from, sides.fromStarts, place.line, place.column);
    const moved = at === null ? null : carryOffset(change.from, change.to, sides, at);
    if (moved === null) return null;
    const line = lineAt(sides.toStarts, moved);
    carried.push(`${place.file}:${line + 1}:${moved - sides.toStarts[line] + 1}`);
  }
  return carried;
}

/**
 * Where the element that opens at `at` in `from` opens in `to`, or null when that is not certain. Lines that are
 * found once in each text, in the same order, are fixed points. The element's own line, when it is one of them, is
 * still there. Otherwise the stretch between the fixed points around it changed, and the element is carried only
 * when its opening lies in what that stretch begins or ends with in both texts, no matter which end it is read
 * from, and the stretch opens as many elements of that name as before. So an element whose words changed, or
 * that got a new line above it, is followed; one that got a twin beside it is not.
 */
function carryOffset(from: string, to: string, { fromStarts, toStarts, anchors }: Sides, at: number): number | null {
  const opening = NAME.exec(from.slice(at, at + 200))?.[0];
  if (!opening || !opensAt(from, at, opening)) return null;
  const line = lineAt(fromStarts, at);
  const own = anchors.find((anchor) => anchor.from === line);
  if (own) {
    const moved = toStarts[own.to] + (at - fromStarts[line]);
    return opensAt(to, moved, opening) ? moved : null;
  }
  const before = anchors.filter((anchor) => anchor.from < line).at(-1);
  const after = anchors.find((anchor) => anchor.from > line);
  const fromStart = before ? fromStarts[before.from + 1] : 0;
  const fromEnd = after ? fromStarts[after.from] : from.length;
  const toStart = before ? toStarts[before.to + 1] : 0;
  const toEnd = after ? toStarts[after.to] : to.length;
  const was = from.slice(fromStart, fromEnd);
  const is = to.slice(toStart, toEnd);
  const into = at - fromStart;
  if (count(was, opening) !== count(is, opening)) return null;
  let head = 0;
  while (head < was.length && head < is.length && was[head] === is[head]) head++;
  let tail = 0;
  while (tail < was.length && tail < is.length && was[was.length - 1 - tail] === is[is.length - 1 - tail]) tail++;
  // The opening with the character after its name, which ends the name.
  const found = new Set<number>();
  if (into + opening.length + 1 <= head) found.add(toStart + into);
  if (into >= was.length - tail) found.add(toStart + is.length - (was.length - into));
  if (found.size !== 1) return null;
  const [moved] = found;
  return opensAt(to, moved, opening) ? moved : null;
}

/** Whether an element of the name `opening` (`<h2`) opens at `at`: the name is followed by what ends a name. */
function opensAt(text: string, at: number, opening: string): boolean {
  const next = text[at + opening.length];
  return text.startsWith(opening, at) && next !== undefined && !NAME_CHAR.test(next);
}

/** How many elements of the name `opening` open in a text. */
function count(text: string, opening: string): number {
  let found = 0;
  for (let at = text.indexOf(opening); at !== -1; at = text.indexOf(opening, at + 1)) if (opensAt(text, at, opening)) found++;
  return found;
}

/**
 * The lines found once in each text, paired, and in the same order in both: of those found once in each, the
 * longest run whose order the change kept.
 */
function fixedPoints(fromLines: string[], toLines: string[]): { from: number; to: number }[] {
  const seen = new Map<string, { from: number; to: number; inFrom: number; inTo: number }>();
  const entry = (line: string) => {
    let one = seen.get(line);
    if (!one) seen.set(line, (one = { from: -1, to: -1, inFrom: 0, inTo: 0 }));
    return one;
  };
  fromLines.forEach((line, index) => {
    const one = entry(line);
    one.inFrom++;
    one.from = index;
  });
  toLines.forEach((line, index) => {
    const one = entry(line);
    one.inTo++;
    one.to = index;
  });
  const pairs = [...seen.values()].filter((one) => one.inFrom === 1 && one.inTo === 1).sort((a, b) => a.from - b.from);
  // The longest run of pairs whose places in `to` rise as well, found by patience.
  const tops: number[] = [];
  const back: number[] = [];
  pairs.forEach((pair, index) => {
    let low = 0;
    let high = tops.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (pairs[tops[middle]].to < pair.to) low = middle + 1;
      else high = middle;
    }
    back[index] = low ? tops[low - 1] : -1;
    tops[low] = index;
  });
  const run: { from: number; to: number }[] = [];
  for (let index = tops.length ? tops[tops.length - 1] : -1; index !== -1; index = back[index]) run.push({ from: pairs[index].from, to: pairs[index].to });
  return run.reverse();
}

/** Where each line of a text starts. A line ends as the parser ends one: at \n, \r\n, \r,   or  . */
function lineStarts(text: string): number[] {
  const starts = [0];
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at);
    if (code === 13 && text.charCodeAt(at + 1) === 10) continue;
    if (code === 10 || code === 13 || code === 0x2028 || code === 0x2029) starts.push(at + 1);
  }
  return starts;
}

/** Each line of a text, with what ends it. */
function linesOf(text: string, starts: number[]): string[] {
  return starts.map((start, index) => text.slice(start, starts[index + 1] ?? text.length));
}

/** The line, counted from 0, that a place in a text is on. */
function lineAt(starts: number[], at: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (starts[middle] <= at) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** The place in a text of a line and column as a stamp writes them, both from 1, or null when the text has no such place. */
function offsetOf(text: string, starts: number[], line: number, column: number): number | null {
  if (line < 1 || line > starts.length || column < 1) return null;
  const at = starts[line - 1] + column - 1;
  const end = starts[line] ?? text.length;
  return at < end ? at : null;
}
