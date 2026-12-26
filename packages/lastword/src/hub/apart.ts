import { type Call, type Reading, readings, replayedAll, standsOnce } from './record.js';

/** One change of a file. */
export interface Step {
  /** Which change this is of all that were made in the project, counted up. */
  nth: number;
  /** The note it was made for. Empty for one that goes with no note: a retyped text, or what was made for a note that is resolved. */
  note: string;
  /** The calls that made it. Left out of a change that was only found: someone saved the file themselves. */
  calls?: Call[];
  /** What the file held after it. */
  after: string | null;
}

/** What a file held, and what was made of it since, one change after another. */
export interface History {
  before: string | null;
  steps: Step[];
}

/** Why the changes of one note cannot be taken out of a file by themselves. */
export type NotApart =
  /** Someone saved the file themselves, and what they changed does not lie clear of what the note did. */
  | 'changed-since'
  /** A change for something else was made in, or with, what the note wrote: without the note it is not the same change. */
  | 'built-on'
  /** What the file holds without the note can be read in more than one way, or the calls for the note are not known. */
  | 'unsure';

/** In how many ways what others changed may be read, and how many texts replaying it may give, before there is no answer. */
const MAX_WAYS = 32;
const MAX_PATHS = 16;
/** How many lines around a change may be needed to tell where it is. */
const MAX_AROUND = 100;

/**
 * A file without the changes that were made for one note, while all others stay. Three things make it certain, and
 * without any of them there is no answer:
 *
 * 1. The calls of each change, replayed on what the file held before it, give what it held after it.
 * 2. The other changes replay on the file without the note's: each finds the text it replaced, once.
 * 3. The note's changes, replayed on that, give what the file holds now. So the order of the two does not matter:
 *    neither was made in what the other wrote, and the result of step 2 is the file without the note.
 *
 * A change that was only found has no calls. It is read as one run of lines that was replaced, and has to lie `clear`
 * of what the note did.
 */
export function without({ before, steps }: History, note: string): History | { why: NotApart } {
  const first = steps.findIndex((step) => step.note === note);
  const kept = steps.slice(0, first);
  const since = steps.slice(first);
  const start = kept.length ? kept[kept.length - 1].after : before;
  // Nothing else was made in the file since: it goes back to what it was, whole. Someone may have done that already.
  const last = since[since.length - 1];
  const back = !last.calls && last.after === start;
  if (since.every((step) => step.note === note || (back && !step.calls))) return { before, steps: kept };

  let why: NotApart = since.some((step) => step.note !== note && !step.calls) ? 'changed-since' : 'unsure';
  for (const reading of readings(start)) {
    const moves = readAs(reading, start, since);
    if (!moves) continue;
    const left = leftBy(moves, note, reading.lf);
    if (typeof left === 'string') why = left;
    else return { before, steps: [...kept, ...left.map(({ step, after }) => ({ ...step, after: reading.write(after) }))] };
  }
  return { why };
}

/** A change, as the agent would see the file before and after it. */
interface Move {
  step: Step;
  before: string | null;
  after: string | null;
}

/** The changes read one way, or null when one of them cannot be, or its calls do not give what the file held after it. */
function readAs({ see, lf }: Reading, start: string | null, steps: Step[]): Move[] | null {
  const moves: Move[] = [];
  let before = see(start);
  for (const step of steps) {
    const after = see(step.after);
    if (before === undefined || after === undefined) return null;
    if (step.calls && !replayedAll(before, step.calls, lf).has(after)) return null;
    moves.push({ step, before, after });
    before = after;
  }
  return moves;
}

/** The other changes as they are without the note's, each with what the file then holds after it, or why there is no telling. */
function leftBy(moves: Move[], note: string, lf: boolean): Move[] | NotApart {
  const mine = moves.filter(({ step }) => step.note === note);
  const others = moves.filter(({ step }) => step.note !== note);
  if (mine.some(({ step }) => !step.calls)) return 'unsure';
  const found = others.some(({ step }) => !step.calls);
  if (found && !clear(moves, note, lf)) return 'changed-since';

  // Each way the others' changes can be read has to lead to the same.
  let ways: Call[][][] = [[]];
  for (const { step, before, after } of others) {
    const read = step.calls ? [step.calls] : places(before, after).map((call) => [call]);
    ways = ways.flatMap((way) => read.map((calls) => [...way, calls]));
    if (!ways.length || ways.length > MAX_WAYS) return 'changed-since';
  }
  const calls = mine.flatMap(({ step }) => step.calls!);
  const now = moves[moves.length - 1].after;
  const answers = new Map<string, (string | null)[]>();
  for (const way of ways) {
    const paths = pathsOf(moves[0].before, way, lf, true).filter((path) => replayedAll(path[path.length - 1], calls, lf, true).has(now));
    if (!paths.length) return found ? 'changed-since' : 'built-on';
    for (const path of paths) answers.set(JSON.stringify(path), path);
  }
  if (answers.size !== 1) return found ? 'changed-since' : 'unsure';
  const [[...states]] = answers.values();
  return others.map((move, index) => ({ ...move, after: states[index] }));
}

/** What a text may be after each of these changes, one list for each way they can be replayed; none when there are too many. */
function pathsOf(start: string | null, changes: Call[][], lf: boolean, once = false): (string | null)[][] {
  let paths: (string | null)[][] = [[]];
  for (const calls of changes) {
    paths = paths.flatMap((path) => [...replayedAll(path.length ? path[path.length - 1] : start, calls, lf, once)].map((text) => [...path, text]));
    if (paths.length > MAX_PATHS) return [];
  }
  return paths;
}

// ---- Changes that were only found ----

/** Lines of a text: from this one on, and before that one. */
type Lines = [from: number, to: number];

/**
 * Whether each change that was only found lies clear of what the note did: between the two is a line that stands once
 * in the file, before and after the later of them. Without one, equal lines can pass for one another, and the change
 * may be read on the wrong side of the note's.
 */
function clear(moves: Move[], note: string, lf: boolean): boolean {
  let mine: Lines[] = [];
  let found: Lines[] = [];
  for (const { step, before, after } of moves) {
    // One call at a time: two places that a run changed are not taken for all that is between them.
    const paths = step.calls ? pathsOf(before, step.calls.map((call) => [call]), lf).filter((path) => path[path.length - 1] === after) : [[after]];
    if (paths.length !== 1) return false;
    let text = before;
    for (const next of paths[0]) {
      if (text === null || next === null) return false;
      if (text === next) continue;
      const was = text.split('\n');
      const is = next.split('\n');
      const { from, wasTo, isTo } = differ(was, is);
      const marks = (line: string): boolean => !!line.trim() && [was, is].every((lines) => lines.filter((one) => one === line).length === 1);
      const apart = ([start, end]: Lines): boolean => (end <= from ? was.slice(end, from) : start >= wasTo ? was.slice(wasTo, start) : []).some(marks);
      if (step.note === note ? !found.every(apart) : !step.calls && !mine.every(apart)) return false;
      const by = isTo - wasTo;
      const moved = ([start, end]: Lines): Lines => (end <= from ? [start, end] : start >= wasTo ? [start + by, end + by] : [Math.min(start, from), Math.max(end, wasTo) + by]);
      mine = mine.map(moved);
      found = found.map(moved);
      if (step.note === note) mine.push([from, isTo]);
      else if (!step.calls) found.push([from, isTo]);
      text = next;
    }
  }
  return true;
}

/** The lines in which two texts differ, with every line that the difference can be read in when equal lines stand beside it. */
function differ(was: string[], is: string[]): { from: number; wasTo: number; isTo: number } {
  const { head, tail } = sameEnds(was, is);
  const from = Math.min(head, Math.min(was.length, is.length) - tail);
  const to = (lines: string[], other: string[]): number => Math.max(lines.length - tail, head + Math.max(0, lines.length - other.length));
  return { from, wasTo: to(was, is), isTo: to(is, was) };
}

/** How many lines two texts have in common at the start, and at the end. */
function sameEnds(was: string[], is: string[]): { head: number; tail: number } {
  const most = Math.min(was.length, is.length);
  let head = 0;
  while (head < most && was[head] === is[head]) head++;
  let tail = 0;
  while (tail < most && was[was.length - 1 - tail] === is[is.length - 1 - tail]) tail++;
  return { head, tail };
}

/**
 * The difference between two texts as a call that replaces one run of whole lines, for each place it can be read at:
 * with equal lines beside it there are several, and none are given when they are too many. Each takes in as many
 * lines around it as it needs to stand once.
 */
function places(before: string | null, after: string | null): Call[] {
  if (before === null || after === null) return [];
  const was = before.split('\n');
  const is = after.split('\n');
  const { head, tail } = sameEnds(was, is);
  const most = Math.min(was.length, is.length);
  const first = Math.min(head, most - tail);
  if (head - first > MAX_WAYS) return [];
  const calls: Call[] = [];
  for (let above = first; above <= head; above++) {
    const below = Math.min(tail, most - above);
    for (let around = 0; around <= Math.min(MAX_AROUND, was.length); around++) {
      const cut = (lines: string[]): string => lines.slice(Math.max(0, above - around), lines.length - Math.max(0, below - around)).join('\n');
      const old_string = cut(was);
      if (!old_string || !standsOnce(before, old_string)) continue;
      calls.push({ tool: 'Edit', input: { old_string, new_string: cut(is) } });
      break;
    }
  }
  return calls;
}

/** Words that Last Word retyped in a file, as the call that would do it. Undefined when that would not say which of several equal lines they are in. */
export function asCall(before: string, after: string): Call | undefined {
  const { see } = readings(before).at(-1)!;
  const was = (see(before) ?? '').split('\n');
  const is = (see(after) ?? '').split('\n');
  if (was.length !== is.length) return undefined;
  const { head, tail } = sameEnds(was, is);
  const [old_string, new_string] = [was, is].map((lines) => lines.slice(head, lines.length - tail).join('\n'));
  return old_string && standsOnce(was.join('\n'), old_string) ? { tool: 'Edit', input: { old_string, new_string } } : undefined;
}
