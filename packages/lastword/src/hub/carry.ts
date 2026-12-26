import { isDeepStrictEqual } from 'node:util';
import { parseStamp } from '../core/stamp.js';
import type { Edit, Resolution, SourceRange } from '../shared/protocol.js';
import type { FileTurn } from './record.js';

/**
 * Follows an element, and words of the code, through a change of their file, from the whole text before and after. Edits
 * hold the places of their elements (`file:line:column`) and of their words, which a change above them moves.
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

/** Where the element of an edit is written, by its own place and those of what is around it, nearest first, and where its words are. */
export type Places = Pick<Edit['target'], 'parent' | 'callers' | 'gone'> & Pick<Edit, 'resolution'>;

/** The words an edit starts from stand in the code until they are changed for it. */
const wordsStand = ({ status }: Edit): boolean => status !== 'applied' && status !== 'landed';

const placesOf = (edit: Edit): Places => {
  const { parent, callers, gone } = edit.target;
  return { ...(parent ? { parent } : {}), callers, ...(gone ? { gone } : {}), ...(edit.resolution && wordsStand(edit) ? { resolution: edit.resolution } : {}) };
};

const sameElement = (one: Places, other: Places): boolean => isDeepStrictEqual({ ...one, resolution: 0 }, { ...other, resolution: 0 });

type Changed = Map<string, FileChange>;
const byFile = (changes: FileChange[]): Changed => new Map(changes.filter((change) => change.from !== change.to).map((change) => [change.file, change]));
const backward = (changes: FileChange[]): FileChange[] => changes.map(({ file, from, to }) => ({ file, from: to, to: from }));

/** Where places are after the changes, or null when one of them is not certain. */
function carried({ parent, callers, gone, resolution }: Places, changed: Changed): Places | null {
  if (gone) return { callers: certain(callers, changed), gone };
  const own = parent && carryStamps([parent], changed);
  const around = carryStamps(callers, changed);
  const words = resolution && carryWords(resolution, changed);
  if ((parent && !own) || !around || (resolution && !words)) return null;
  return { ...(own ? { parent: own[0] } : {}), callers: around, ...(words ? { resolution: words } : {}) };
}

const certain = (stamps: string[], changed: Changed): string[] => stamps.flatMap((stamp) => carryStamps([stamp], changed) ?? []);

/**
 * What is left of an edit's places when one of them is not certain. Its element says enough by itself. A text that is not
 * written yet needs its words too, and only those in the element itself are found without what is around it.
 */
function rest(edit: Edit, { parent, callers, resolution }: Places, changed: Changed): Places {
  const [own] = parent ? certain([parent], changed) : [];
  const words = resolution && carryWords(resolution, changed);
  const inside = words?.kind === 'literal' && words.confidence === 'exact' && !words.attribute;
  const around = certain(callers, changed);
  if (!own || (edit.kind === 'text' && wordsStand(edit) && !inside)) return { callers: around, gone: true };
  return { parent: own, callers: around, ...(words ? { resolution: words } : {}) };
}

/** Where the words of an edit are after the changes, or null when one place is not certain. */
function carryWords(resolution: Resolution, changed: Changed): Resolution | null {
  const carry = (range: SourceRange): SourceRange | null => {
    const change = changed.get(range.file);
    return change ? carryRange(range, change) : range;
  };
  if (resolution.kind === 'data') return resolution;
  if (resolution.kind === 'ambiguous') {
    const candidates = resolution.candidates.flatMap((range) => carry(range) ?? []);
    return candidates.length === resolution.candidates.length ? { ...resolution, candidates } : null;
  }
  const source = carry(resolution.source);
  return source && { ...resolution, source };
}

/** Gives an edit other places, and says whether they are other. */
function pinTo(edit: Edit, places: Places): boolean {
  const words = wordsStand(edit);
  if (sameElement(placesOf(edit), places) && (!words || isDeepStrictEqual(edit.resolution, places.resolution))) return false;
  const { gone: _, ...target } = edit.target;
  edit.target = { ...target, parent: places.parent, callers: places.callers, ...(places.gone ? { gone: true } : {}) };
  if (words) edit.resolution = places.resolution;
  return true;
}

/** Moves the places of each edit along with the changes, and says whether one moved. One not certain in full keeps its places. */
export function carryPlaces(edits: Edit[], changes: FileChange[]): boolean {
  const changed = byFile(changes);
  return edits.map((edit) => pinTo(edit, carried(placesOf(edit), changed) ?? placesOf(edit))).includes(true);
}

/** Where an edit was before the changes, or null when that is not certain. A text that is written in its own element needs no more than that. */
export function placesBefore(edit: Edit, changes: FileChange[]): Places | null {
  const back = byFile(backward(changes));
  const places = carried(placesOf(edit), back) ?? (edit.kind === 'text' ? rest(edit, placesOf(edit), back) : null);
  return places?.gone ? null : places;
}

/** Where a text of a file started before the changes, or null when that is not certain. */
export function textBefore(source: SourceRange, changes: FileChange[]): number | null {
  const change = byFile(backward(changes)).get(source.file);
  return change ? (carryRange(source, change)?.start ?? null) : source.start;
}

/** Where an edit is in a version that `changed` puts in. A note that is not certain keeps its places, for the page to find it by its kind and its words. */
const within = (edit: Edit, places: Places, changed: Changed): Places => carried(places, changed) ?? (edit.kind === 'note' ? places : rest(edit, places, changed));

/** What was made on something only a version has: where that was, with the files as the version left them. */
export interface Lost {
  on: FileTurn[];
  places: Places;
}

/** Remembers where an edit is in a version. */
export const lostWith = (edit: Edit, on: FileTurn[]): Lost => ({ on, places: placesOf(edit) });

/** Gives an edit the place it had in a version, which is in the code again and now leaves the files as in `files`. */
export function findAgain(edit: Edit, { on, places }: Lost, files: FileTurn[]): void {
  const changes = on.map(({ file, after }): FileChange => ({ file, from: after, to: files.find((one) => one.file === file)?.after ?? null }));
  const now = carried(places, byFile(changes));
  if (now) pinTo(edit, now);
}

/**
 * Where each edit is in the code without the version `changes` puts in. `before` holds where they were when it went in:
 * they go back to exactly that. One made since is followed back out of the version.
 */
export function placesWithout(edits: Edit[], before: Record<string, Places>, changes: FileChange[]): Record<string, Places> {
  const there = byFile(changes);
  const back = byFile(backward(changes));
  return Object.fromEntries(
    edits.map((edit) => {
      const now = placesOf(edit);
      const was = before[edit.id];
      // One that was sent again meanwhile has places of its own.
      const kept = was && (sameElement(now, was) || sameElement(now, within(edit, was, there)));
      return [edit.id, kept ? was : (carried(now, back) ?? rest(edit, now, back))];
    }),
  );
}

/** Pins each edit to where `before` says it is in the code without a version, as `changes` moves it. */
export function pinEdits(edits: Edit[], before: Record<string, Places>, changes: FileChange[]): void {
  const changed = byFile(changes);
  for (const edit of edits) if (before[edit.id]) pinTo(edit, within(edit, before[edit.id], changed));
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

/** Where a stretch of a file is after a change of it, or null when that is not certain. */
function carryRange(range: SourceRange, change: FileChange): SourceRange | null {
  const { from, to } = change;
  if (from === null || to === null) return null;
  const sides = sidesOf(change, from, to);
  const text = from.slice(range.start, range.end);
  const start = carryOffset(from, to, sides, range.start, text, (one, at) => one.startsWith(text, at));
  if (start === null) return null;
  const end = start + text.length;
  const line = lineAt(sides.toStarts, start);
  const endLine = lineAt(sides.toStarts, end);
  return { file: range.file, start, end, line: line + 1, column: start - sides.toStarts[line] + 1, endLine: endLine + 1, endColumn: end - sides.toStarts[endLine] + 1 };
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
