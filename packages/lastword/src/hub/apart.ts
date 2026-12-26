import { type Call, replayed } from './record.js';

/** A call that changed a file, and the note it was made for. The agent takes one note at a time, so each call has one. */
export interface NoteCall extends Call {
  note: string;
}

/** Why the changes of one note cannot be taken out of a file by themselves. */
export type NotApart =
  /** The file does not hold what the calls made of it: something else changed it since. */
  | 'changed-since'
  /** A change for another note was made in, or with, what this note wrote: without this one it is not the same change. */
  | 'built-on'
  /** The calls can be read in more than one way, or one of them never said how it ended. */
  | 'unsure';

/**
 * What a file holds without the changes that were made for one note, while what was made for other notes stays.
 * `original` is what the file held before the first of the calls, `now` what it holds, and the calls are in the
 * order they were made. Three things make the answer certain, and without any of them there is none:
 *
 * 1. The calls, replayed on the original, give exactly what the file holds now. So nothing but these calls changed it.
 * 2. The calls for the other notes replay on the original without this note's: each finds the text it replaced, once.
 * 3. This note's calls, replayed on that result, give what the file holds now. So the order of the two does not
 *    matter: neither was made in what the other wrote, and the result of step 2 is the file without this note.
 */
export function without(original: string | null, calls: NoteCall[], note: string, now: string | null): { text: string | null } | { why: NotApart } {
  const made = calls.filter((call) => call.done !== false);
  if (made.some((call) => call.done === undefined)) return { why: 'unsure' };
  const mine = made.filter((call) => call.note === note);
  const others = made.filter((call) => call.note !== note);
  if (!mine.length) return { why: 'unsure' };
  // Nothing else was made in the file: it goes back to what it was, whole.
  if (!others.length) return play(original, made, now) ? { text: original } : { why: 'changed-since' };

  let found: { text: string | null } | { why: NotApart } = { why: 'changed-since' };
  for (const { start, lf, finish } of readings(original)) {
    const end = now === null ? null : unfinished(now, lf, original);
    if (end === undefined) continue;
    if (!all(start, made, lf).has(end)) continue;
    // Each way the others' calls can be read, as long as this note's then lead to the file as it is.
    const left = [...all(start, others, lf, true)].filter((text) => all(text, mine, lf).has(end));
    if (left.length === 1) return { text: left[0] === null ? null : finish(left[0]) };
    found = { why: left.length ? 'unsure' : 'built-on' };
  }
  return found;
}

/** Whether the calls, replayed on a text, give another. */
function play(start: string | null, calls: Call[], end: string | null): boolean {
  return readings(start).some(({ start: text, lf, finish }) => [...all(text, calls, lf)].some((one) => (one === null ? end === null : finish(one) === end)));
}

/**
 * The ways Claude Code may have read a file: it hides a byte-order mark and Windows line ends from the agent, and
 * writes them back.
 */
function readings(text: string | null): { start: string | null; lf: boolean; finish: (text: string) => string }[] {
  if (text === null) return [{ start: null, lf: false, finish: (one) => one }];
  const bom = text.startsWith('\ufeff') ? '\ufeff' : '';
  const bare = text.slice(bom.length);
  if (bare.includes('\r\n')) return [{ start: bare.replaceAll('\r\n', '\n'), lf: true, finish: (one) => bom + one.replaceAll('\n', '\r\n') }];
  return bom ? [{ start: bare, lf: false, finish: (one) => bom + one }] : [{ start: text, lf: false, finish: (one) => one }];
}

/** What the file holds now, read the way the original was. Undefined when it cannot be: it has other line ends, or no mark. */
function unfinished(now: string, lf: boolean, original: string | null): string | undefined {
  const bom = original?.startsWith('\ufeff') ? '\ufeff' : '';
  if (!now.startsWith(bom)) return undefined;
  const bare = now.slice(bom.length);
  if (!lf) return bare;
  // Every line end is a Windows one, as the agent's tool writes them back.
  return /(^|[^\r])\n/.test(bare) ? undefined : bare.replaceAll('\r\n', '\n');
}

/**
 * Every text the calls can make of one. With `once`, a call that replaces a text must find it once, as the agent's
 * tool asks: found twice, it is not known which of the two the agent meant when the file held something else.
 */
function all(start: string | null, calls: Call[], lf: boolean, once = false): Set<string | null> {
  let texts = new Set<string | null>([start]);
  for (const call of calls) {
    const next = new Set<string | null>();
    for (const text of texts) {
      if (once && call.tool !== 'Write' && call.input.replace_all !== true && text !== null && timesIn(text, call.input.old_string) !== 1) continue;
      for (const one of replayed(call, text, lf)) next.add(one);
    }
    if (next.size > 16) return new Set();
    texts = next;
  }
  return texts;
}

const timesIn = (text: string, piece: unknown): number => (typeof piece === 'string' && piece ? text.split(piece).length - 1 : 0);
