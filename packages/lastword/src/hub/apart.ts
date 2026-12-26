import { type Call, type Reading, type Swap, readings, swapped, swapsOf } from './record.js';

/** One change of a file. */
export interface Step {
  /** Which change this is of all that were made in the project, counted up. */
  nth: number;
  /** The note it was made for. Empty for one that goes with no note: a retyped text, or what was made for a note that is resolved. */
  note: string;
  /** The calls that made it, in the file as it was then. Left out of a change that was only found: someone saved the file themselves. */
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
  /** A change for something else was made in what the note wrote: without the note it is not the same change. */
  | 'built-on'
  /** What the file holds cannot be told from the calls. */
  | 'unsure';

/**
 * A file without the changes that were made for one note, while all others stay, or why there is no telling.
 *
 * Every call says which place of the file it changed. So the places that are the note's are known, with what would
 * stand there without it, and they are followed through all that was changed since. A change in one of them is made on
 * top of the note, and then there is no answer. Any other lies between them and is the same without the note.
 *
 * A change that was only found says no place. It is read as one run of lines that was replaced, and has to lie clear of
 * what is the note's: with a line in between that stands once in the file. Without such a line, equal lines can pass
 * for one another, and the change may be read on the wrong side of the note's.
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
    const left = leftBy(moves, note);
    if (typeof left === 'string') why = left;
    else return { before, steps: [...kept, ...left.map((step) => ({ ...step, after: reading.write(step.after) }))] };
  }
  return { why };
}

/** A change, as the agent would see the file before and after it. */
interface Move {
  step: Step;
  before: string | null;
  after: string | null;
  /** The places it changed; left out of a change that was only found. */
  swaps?: Swap[];
}

/** The changes read one way, or null when one of them cannot be, or its calls do not give what the file held after it. */
function readAs(reading: Reading, start: string | null, steps: Step[]): Move[] | null {
  const moves: Move[] = [];
  let held = start;
  for (const step of steps) {
    const before = reading.see(held);
    const after = reading.see(step.after);
    const swaps = step.calls && swapsOf(step.calls, held, step.after, reading);
    if (before === undefined || after === undefined || swaps === null) return null;
    moves.push({ step, before, after, ...(swaps ? { swaps } : {}) });
    held = step.after;
  }
  return moves;
}

/** A part of a text that is the note's: from here to there, and what would stand there without the note. */
interface Own {
  from: number;
  to: number;
  was: string;
  /** The note only took something away: what stands there now stood there before. */
  drops: boolean;
  /** The note changed it more than once, so nothing says what goes with what in it. */
  mixed: boolean;
}

/** A place that was changed, with no more around it than it needs. */
interface Place extends Swap {
  /** Something was added, and nothing else. */
  adds: boolean;
  /** Something was taken away, and nothing else. */
  drops: boolean;
}

/** The other changes as they are without the note's, each with what the file then holds after it, or why there is no telling. */
function leftBy(moves: Move[], note: string): Step[] | NotApart {
  const left: Step[] = [];
  let own: Own[] = [];
  // The file without the note's changes. Its first change is the note's.
  let text = moves[0].before;
  for (const { step, before, after, swaps } of moves) {
    if (step.note === note) {
      if (!swaps) return 'unsure';
      let now = before ?? '';
      for (const swap of swaps) {
        own = taken(own, narrowed(swap, now), text ?? '');
        now = swapped(now, swap);
      }
      continue;
    }
    const why = swaps ? 'built-on' : 'changed-since';
    // The note made the file, or the file is gone.
    if (text === null || before === null || after === null) return why;
    const calls: Call[] = [];
    let now = before;
    const retyped = isRetyped(step);
    for (const swap of swaps ?? [{ at: 0, from: before, to: after, whole: true }]) {
      const place = retyped ? { ...swap, adds: false, drops: false } : narrowed(swap, now);
      const next = swapped(now, place);
      if (swap.whole && !clear(own, place, now, next)) return why;
      const apart = placeOf(own, place, now, text) ?? (retyped ? quoted(own, place, now) : null);
      if (!apart) return why;
      own = apart.own;
      now = next;
      text = swapped(text, { ...place, at: apart.at });
      calls.push(swap.whole ? { tool: 'Write', input: { content: text } } : { tool: retyped ? WORDS : 'Edit', input: { at: apart.at, old_string: place.from, new_string: place.to } });
    }
    left.push({ ...step, after: text, ...(swaps ? { calls } : {}) });
  }
  return left;
}

/** By how much what stands after these parts is moved by taking the note out. */
const shiftOf = (own: Own[]): number => own.reduce((sum, { from, to, was }) => sum + was.length - (to - from), 0);

/** The note's parts once something was changed outside of them. */
const moved = (own: Own[], { at, from, to }: Swap): Own[] =>
  own.map((part) => (part.to <= at ? part : { ...part, from: part.from + to.length - from.length, to: part.to + to.length - from.length }));

/** The note's parts once it changed one more place. `text` is the file without the note. */
function taken(own: Own[], swap: Place, text: string): Own[] {
  const end = swap.at + swap.from.length;
  // What was put just where something was taken away is one part with it: nothing says which of the two comes first.
  const met = own.filter((part) => (part.drops || swap.drops ? part.from <= end && part.to >= swap.at : part.from < end && part.to > swap.at));
  const others = own.filter((part) => !met.includes(part));
  const from = Math.min(swap.at, ...met.map((part) => part.from));
  const last = Math.max(end, ...met.map((part) => part.to));
  const start = from + shiftOf(others.filter((part) => part.to <= from));
  const was = text.slice(start, start + last - from + shiftOf(met));
  const to = last + swap.to.length - swap.from.length;
  return [...moved(others, swap), { from, to, was, drops: from === to || (!met.length && swap.drops), mixed: met.length > 0 }];
}

/** A place in the file without the note, and the note's parts once it was changed. */
interface Apart {
  at: number;
  own: Own[];
}

/**
 * Where a place of the file as it is `now` is in the file `without` the note, or null when that is not known: the note
 * wrote in it, something was added just where the note took something away, or where two of its parts meet, or lines
 * would run together that are apart now.
 */
function placeOf(own: Own[], place: Place, now: string, without: string): Apart | null {
  const { at, from, adds } = place;
  const end = at + from.length;
  const beside = own.filter((part) => part.from <= end && part.to >= at);
  if (beside.some((part) => part.from < end && part.to > at)) return null;
  if (adds && (beside.some((part) => part.drops || (part.mixed && part.was)) || (!from && beside.length > 1))) return null;
  const there = at + shiftOf(own.filter((part) => part.to <= at));
  if (beside.length && !keepsLines(own, place, now, without.slice(0, there))) return null;
  return { at: there, own: moved(own, place) };
}

/**
 * Whether a place that meets a part of the note leaves the line ends there as they are. What stands beside it without
 * the note is something else, which counts on them. `before` is what stands before the place without the note.
 */
function keepsLines(own: Own[], { at, from, to }: Swap, now: string, before: string): boolean {
  const end = at + from.length;
  const startsLine = (text: string): boolean => !text || text.endsWith('\n');
  const endsLine = (text: string): boolean => !text || text.startsWith('\n');
  const leads = own.some((part) => part.from === end);
  if (leads && startsLine(now.slice(0, end)) !== startsLine(now.slice(0, at) + to)) return false;
  // At the start of a line, with the note and without it, what comes may be a line end or not.
  const follows = own.some((part) => part.to === at) && !(startsLine(now.slice(0, at)) && startsLine(before));
  return !follows || endsLine(now.slice(at)) === endsLine(to + now.slice(end));
}

/** Whether a line that stands once in the file, before and after a change, lies between the change and each of the note's parts. */
function clear(own: Own[], { at, from }: Swap, was: string, is: string): boolean {
  const [before, after] = [was, is].map((text) => {
    const times = new Map<string, number>();
    for (const line of text.split('\n')) times.set(line, (times.get(line) ?? 0) + 1);
    return times;
  });
  return own.every((part) => {
    const [start, end] = part.to <= at ? [part.to, at] : [at + from.length, part.from];
    const lines = was.slice(start, end).split('\n');
    // Not the pieces of lines at either end.
    if (start > 0 && was[start - 1] !== '\n') lines.shift();
    if (end < was.length && was[end] !== '\n') lines.pop();
    return lines.some((line) => line.trim() && before.get(line) === 1 && after.get(line) === 1);
  });
}

/**
 * What a call changed in a text, without the lines around it that it only quoted to say where. Where equal lines stand
 * beside a new one, all that it could be are taken in.
 */
function narrowed(swap: Swap, text: string): Place {
  const was = swap.from.split('\n');
  const is = swap.to.split('\n');
  const { from, wasTo, isTo, same } = differ(was, is);
  const start = Math.min(...[was, is].map((lines) => lengthOf(lines, from)));
  const [gone, come] = [swap.from.slice(start, lengthOf(was, wasTo)), swap.to.slice(start, lengthOf(is, isTo))];
  const place = { at: swap.at + start, from: gone, to: come, adds: wasTo === from || same >= was.length, drops: isTo === from || same >= is.length };
  if (text[place.at + gone.length] !== '\n') return place;
  // Whole lines are read with the line end after them, and not with the one before. So what comes on the next line meets them.
  if (wasTo > from && isTo > from) return place.adds || place.drops ? { ...place, from: `${gone}\n`, to: `${come}\n` } : place;
  const withOwnEnd = (lines: string): string => lines && `${lines.slice(1)}\n`;
  return from === was.length || from === is.length ? { ...place, at: place.at + 1, from: withOwnEnd(gone), to: withOwnEnd(come) } : place;
}

/** How long so many lines of a text are, with their line ends. The last one has none. */
const lengthOf = (lines: string[], count: number): number => lines.slice(0, count).reduce((sum, line) => sum + line.length + 1, count === lines.length ? -1 : 0);

/** Where two texts, as their lines or their characters, differ, with all that the difference can be read in when equal ones stand beside it. */
function differ(was: ArrayLike<unknown>, is: ArrayLike<unknown>): { from: number; wasTo: number; isTo: number; same: number } {
  const most = Math.min(was.length, is.length);
  let head = 0;
  while (head < most && was[head] === is[head]) head++;
  let tail = 0;
  while (tail < most && was[was.length - 1 - tail] === is[is.length - 1 - tail]) tail++;
  const to = (one: ArrayLike<unknown>, other: ArrayLike<unknown>): number => Math.max(one.length - tail, head + Math.max(0, one.length - other.length));
  return { from: Math.min(head, most - tail), wasTo: to(was, is), isTo: to(is, was), same: head + tail };
}

// ---- Texts that Last Word retyped ----

const WORDS = 'Words';

/** Whether a change is of words that Last Word retyped, and of nothing else. */
export const isRetyped = ({ note, calls }: Pick<Step, 'note' | 'calls'>): boolean => !note && !!calls?.length && calls.every((call) => call.tool === WORDS);

/** Retyped words that a call for the note quoted and did not change: they are in what it wrote, and in what stood there before. */
function quoted(own: Own[], place: Swap, now: string): Apart | null {
  const end = place.at + place.from.length;
  const part = own.find((one) => one.from <= place.at && end <= one.to);
  if (!part || part.mixed) return null;
  const { from, wasTo, isTo } = differ(part.was, now.slice(part.from, part.to));
  const start = place.at - part.from;
  if (start + place.from.length > from && start < isTo) return null;
  const at = start < isTo ? start : start - isTo + wasTo;
  const others = own.filter((one) => one !== part);
  return {
    at: part.from + shiftOf(others.filter((one) => one.to <= part.from)) + at,
    own: [...moved(others, place), { ...part, to: part.to + place.to.length - place.from.length, was: swapped(part.was, { ...place, at }) }],
  };
}

/** Words that Last Word retyped in a file, as a call. The white space that is the same around them is no part of them. */
export function asCall(file: string, { at, from, to }: Swap): Call {
  const most = Math.min(from.length, to.length);
  const same = (one: string | undefined, other: string | undefined): boolean => one === other && !one?.trim();
  let head = 0;
  while (head < most && same(from[head], to[head])) head++;
  let tail = 0;
  while (tail < most - head && same(from.at(-1 - tail), to.at(-1 - tail))) tail++;
  // As the agent sees the file, whose calls stand beside this one.
  const plain = readings(file).filter(({ see }) => see(file) !== undefined).at(-1)!.see;
  const [before, old_string, new_string] = [file.slice(0, at + head), from.slice(head, from.length - tail), to.slice(head, to.length - tail)].map((text) => plain(text) ?? text);
  return { tool: WORDS, input: { at: before.length, old_string, new_string } };
}

