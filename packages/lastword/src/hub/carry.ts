import { parseStamp } from '../core/stamp.js';
import type { Edit, SourceRange } from '../shared/protocol.js';

/**
 * Follows an element through a change of its file, from the whole text before and after. Edits hold the places of
 * their elements (`file:line:column`), which a change above an element moves.
 */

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

/** Whether what is followed through a change is at a place in a text. */
type Stands = (text: string, at: number) => boolean;

/** Read once for each change: a write moves every place of every note in its files. */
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

/** Where the element of a note is written: its own place, and those of what is around it, nearest first. */
export type Places = Pick<Edit['target'], 'parent' | 'callers'>;

const placesOf = ({ target: { parent, callers } }: Edit): Places => ({ ...(parent ? { parent } : {}), callers });

const same = (one: Places, other: Places): boolean => one.parent === other.parent && one.callers.length === other.callers.length && one.callers.every((stamp, index) => stamp === other.callers[index]);

/** Where places are after the changes, by file, or null when one of them is not certain. */
function carried({ parent, callers }: Places, changed: Map<string, FileChange>): Places | null {
  const moved = carryStamps(parent ? [parent, ...callers] : callers, changed);
  return moved && (parent ? { parent: moved[0], callers: moved.slice(1) } : { callers: moved });
}

const byFile = (changes: FileChange[]): Map<string, FileChange> => new Map(changes.filter((change) => change.from !== change.to).map((change) => [change.file, change]));
const backward = (changes: FileChange[]): FileChange[] => changes.map(({ file, from, to }) => ({ file, from: to, to: from }));

/** Pins a note to other places, and says whether they are other. */
function pinTo(note: Edit, places: Places): boolean {
  if (same(placesOf(note), places)) return false;
  note.target = { ...note.target, parent: places.parent, callers: places.callers };
  return true;
}

/** Moves the places of each note along with the changes, and says whether one moved. A note not certain in full keeps its places. */
export function carryPlaces(notes: Edit[], changes: FileChange[]): boolean {
  const changed = byFile(changes);
  return notes.map((note) => pinTo(note, carried(placesOf(note), changed) ?? placesOf(note))).includes(true);
}

/** Where the element of an edit was before the changes, or null when that is not certain. */
export const placesBefore = (edit: Edit, changes: FileChange[]): Places | null => carried(placesOf(edit), byFile(backward(changes)));

/** Where a text of a file started before the changes, or null when that is not certain. */
export function textBefore({ file, start, end }: SourceRange, changes: FileChange[]): number | null {
  const change = byFile(backward(changes)).get(file);
  if (!change) return start;
  const { from, to } = change;
  if (from === null || to === null) return null;
  const text = from.slice(start, end);
  return carryOffset(from, to, sidesOf(change, from, to), start, text, (one, at) => one.startsWith(text, at));
}

/**
 * Where each note is pinned in the code without the version `changes` puts in. `before` holds where they were when it
 * went in: they go back to exactly that. A note made since is followed back out of the version.
 */
export function placesWithout(notes: Edit[], before: Record<string, Places>, changes: FileChange[]): Record<string, Places> {
  const there = byFile(changes);
  const back = byFile(backward(changes));
  return Object.fromEntries(
    notes.map((note) => {
      const now = placesOf(note);
      const was = before[note.id];
      // One that was sent again meanwhile has places of its own.
      const kept = was && (same(now, was) || same(now, carried(was, there) ?? was));
      return [note.id, kept ? was : (carried(now, back) ?? now)];
    }),
  );
}

/** Pins each note to where `before` says it is in the code without a version, as `changes` moves it. */
export function pinNotes(notes: Edit[], before: Record<string, Places>, changes: FileChange[]): void {
  const changed = byFile(changes);
  for (const note of notes) if (before[note.id]) pinTo(note, carried(before[note.id], changed) ?? before[note.id]);
}

/**
 * Where a chain of stamps is after the changes, or null when one of them is not certain: a chain that is carried in
 * part could name another element.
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
    const opening = at === null ? undefined : NAME.exec(change.from.slice(at, at + 200))?.[0];
    const moved = at === null || !opening ? null : carryOffset(change.from, change.to, sides, at, opening, (text, start) => opensAt(text, start, opening));
    if (moved === null) return null;
    const line = lineAt(sides.toStarts, moved);
    carried.push(`${place.file}:${line + 1}:${moved - sides.toStarts[line] + 1}`);
  }
  return carried;
}

/**
 * Where `piece`, which is at `at` in `from`, is in `to`, or null when that is not certain. `stands` says whether it is at
 * a place in a text. One whose surroundings changed, or that got a new line above it, is followed; one that got a twin
 * beside it is not.
 */
function carryOffset(from: string, to: string, { fromStarts, toStarts, anchors }: Sides, at: number, piece: string, stands: Stands): number | null {
  if (!stands(from, at)) return null;
  const line = lineAt(fromStarts, at);
  const own = anchors.find((anchor) => anchor.from === line);
  // Its whole line is found once in each text.
  if (own) {
    const moved = toStarts[own.to] + (at - fromStarts[line]);
    return stands(to, moved) ? moved : null;
  }
  // Otherwise it lies in the stretch between the fixed points around it, in what did not change at either end.
  const before = anchors.filter((anchor) => anchor.from < line).at(-1);
  const after = anchors.find((anchor) => anchor.from > line);
  const fromStart = before ? fromStarts[before.from + 1] : 0;
  const fromEnd = after ? fromStarts[after.from] : from.length;
  const toStart = before ? toStarts[before.to + 1] : 0;
  const toEnd = after ? toStarts[after.to] : to.length;
  const was = from.slice(fromStart, fromEnd);
  const is = to.slice(toStart, toEnd);
  const into = at - fromStart;
  if (count(was, piece, stands) !== count(is, piece, stands)) return null;
  let head = 0;
  while (head < was.length && head < is.length && was[head] === is[head]) head++;
  let tail = 0;
  while (tail < was.length && tail < is.length && was[was.length - 1 - tail] === is[is.length - 1 - tail]) tail++;
  // The piece with the character after it, which ends the name of an element.
  const found = new Set<number>();
  if (into + piece.length + 1 <= head) found.add(toStart + into);
  if (into >= was.length - tail) found.add(toStart + is.length - (was.length - into));
  if (found.size !== 1) return null;
  const [moved] = found;
  return stands(to, moved) ? moved : null;
}

/** Whether an element of the name `opening` (`<h2`) opens at `at`: the name is followed by what ends a name. */
function opensAt(text: string, at: number, opening: string): boolean {
  const next = text[at + opening.length];
  return text.startsWith(opening, at) && next !== undefined && !NAME_CHAR.test(next);
}

/** How many times a piece stands in a text. */
function count(text: string, piece: string, stands: Stands): number {
  let found = 0;
  for (let at = text.indexOf(piece); at !== -1; at = text.indexOf(piece, at + 1)) if (stands(text, at)) found++;
  return found;
}

/** The lines found once in each text, paired: the longest run of them whose order the change kept. */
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

/** Where each line of a text starts. A line ends as the parser ends one: at \n, \r\n, \r, U+2028 or U+2029. */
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
