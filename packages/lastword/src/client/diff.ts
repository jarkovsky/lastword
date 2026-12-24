/**
 * Which words of a text changed, to mark them in both wordings. Apart from the DOM, so that it can be tested.
 */

/** A run of a wording: words that both wordings share, words that changed, or a gap where shared words were left out. */
export interface Piece {
  text: string;
  kind: 'same' | 'changed' | 'gap';
}

/** Both wordings, each cut into runs in the same order. */
export interface Marked {
  before: Piece[];
  after: Piece[];
}

/** How many words of what stayed the same are kept on each side of a change, in a long text. */
const CONTEXT = 8;
/** A text longer than this, in characters, is clipped around what changed. */
const LONG = 160;
/** Above this many comparisons the middle of the two texts is marked as changed as a whole. */
const MOST = 60_000;

/** Stands for the words a clipped run leaves out. It starts with a character no text holds, so it is never taken for a word. */
const GAP = '\u0000…';

/** Words, with an apostrophe inside them, runs of space, and any other character on its own. */
const TOKEN = /\s+|[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*|[^\s]/gu;
const WORD = /[\p{L}\p{N}]/u;

type Op = { same: string[] } | { del: string[]; ins: string[] };

/**
 * Marks what changed between two wordings, word by word. Changes that only space or punctuation
 * keeps apart are marked as one, which reads better than every other word marked. A long text keeps
 * a few words on each side of each change and leaves out the rest of what stayed the same.
 */
export function wordDiff(before: string, after: string): Marked {
  let ops = compare(before.match(TOKEN) ?? [], after.match(TOKEN) ?? []);
  ops = slide(join(ops));
  if (Math.max(before.length, after.length) > LONG) ops = clip(ops);
  return { before: side(ops, 'del'), after: side(ops, 'ins') };
}

/** Shared runs and changes between two lists of tokens, from their longest common sequence. */
function compare(a: string[], b: string[]): Op[] {
  // What both start and end with costs nothing to find, and leaves less to compare.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const x = a.slice(start, a.length - end);
  const y = b.slice(start, b.length - end);
  const ops: Op[] = [];
  push(ops, a.slice(0, start), 'same');
  if (x.length * y.length > MOST) {
    ops.push({ del: x, ins: y });
  } else {
    const table: number[][] = Array.from({ length: x.length + 1 }, () => new Array<number>(y.length + 1).fill(0));
    for (let i = x.length - 1; i >= 0; i--) {
      for (let j = y.length - 1; j >= 0; j--) {
        table[i][j] = x[i] === y[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) {
        push(ops, [x[i++]], 'same');
        j++;
      } else if (j < y.length && (i >= x.length || table[i][j + 1] >= table[i + 1][j])) {
        push(ops, [y[j++]], 'ins');
      } else {
        push(ops, [x[i++]], 'del');
      }
    }
  }
  push(ops, a.slice(a.length - end), 'same');
  return ops;
}

/** Adds tokens to the last run when it is of the same kind, or as a run of their own. */
function push(ops: Op[], tokens: string[], kind: 'same' | 'del' | 'ins'): void {
  if (!tokens.length) return;
  const last = ops[ops.length - 1];
  if (kind === 'same') {
    if (last && 'same' in last) last.same.push(...tokens);
    else ops.push({ same: [...tokens] });
    return;
  }
  const change = last && !('same' in last) ? last : null;
  if (change) change[kind].push(...tokens);
  else ops.push(kind === 'del' ? { del: [...tokens], ins: [] } : { del: [], ins: [...tokens] });
}

/** A shared run with no word in it, between two changes, becomes part of one change. */
function join(ops: Op[]): Op[] {
  const out: Op[] = [];
  for (let k = 0; k < ops.length; k++) {
    const op = ops[k];
    const last = out[out.length - 1];
    const next = ops[k + 1];
    if ('same' in op && last && !('same' in last) && next && !('same' in next) && !op.same.some((token) => WORD.test(token))) {
      last.del.push(...op.same, ...next.del);
      last.ins.push(...op.same, ...next.ins);
      k++;
    } else if (!('same' in op) && last && !('same' in last)) {
      last.del.push(...op.del);
      last.ins.push(...op.ins);
    } else {
      out.push('same' in op ? { same: [...op.same] } : { del: [...op.del], ins: [...op.ins] });
    }
  }
  return out;
}

/**
 * Words only added or only taken out can often be marked one space earlier or later with the same
 * meaning. They are marked starting with a word, so that the mark does not begin with a space.
 */
function slide(ops: Op[]): Op[] {
  for (let k = 0; k < ops.length; k++) {
    const op = ops[k];
    if ('same' in op) continue;
    // What both sides of a change begin or end with, a space that joined two changes, is no change.
    const was = ops[k - 1];
    const next = ops[k + 1];
    while (op.del.length > 1 && op.ins.length > 1 && op.del[0] === op.ins[0] && was && 'same' in was) {
      was.same.push(op.del.shift() as string);
      op.ins.shift();
    }
    while (op.del.length > 1 && op.ins.length > 1 && op.del.at(-1) === op.ins.at(-1) && next && 'same' in next) {
      next.same.unshift(op.del.pop() as string);
      op.ins.pop();
    }
    if (!was || !('same' in was) || !next || !('same' in next)) continue;
    const only = op.del.length ? (op.ins.length ? null : op.del) : op.ins;
    if (!only || !/^\s/.test(only[0]) || only[0] !== next.same[0]) continue;
    was.same.push(only.shift() as string);
    only.push(next.same.shift() as string);
  }
  return ops.filter((op) => !('same' in op) || op.same.length);
}

/**
 * Leaves out of each shared run all but a few words next to a change: before the first change,
 * after the last, and on both sides in between. A gap stands where words were left out.
 */
function clip(ops: Op[]): Op[] {
  if (!ops.some((op) => !('same' in op))) return ops;
  return ops.map((op, k) => {
    if (!('same' in op)) return op;
    const first = k === 0;
    const last = k === ops.length - 1;
    const tokens = op.same;
    const words = tokens.filter((token) => WORD.test(token)).length;
    if (first && words > CONTEXT + 2) return { same: [GAP, ...tokens.slice(from(tokens, CONTEXT))] };
    if (last && words > CONTEXT + 2) return { same: [...tokens.slice(0, upTo(tokens, CONTEXT)), GAP] };
    if (!first && !last && words > CONTEXT * 2 + 2) {
      return { same: [...tokens.slice(0, upTo(tokens, CONTEXT)), GAP, ...tokens.slice(from(tokens, CONTEXT))] };
    }
    return op;
  });
}

/** Where the last `count` words of a run start, with the space before them. */
function from(tokens: string[], count: number): number {
  let seen = 0;
  for (let k = tokens.length - 1; k >= 0; k--) {
    if (WORD.test(tokens[k]) && ++seen === count) return k > 0 && /^\s/.test(tokens[k - 1]) ? k - 1 : k;
  }
  return 0;
}

/** Where the first `count` words of a run end, with the space after them. */
function upTo(tokens: string[], count: number): number {
  let seen = 0;
  for (let k = 0; k < tokens.length; k++) {
    if (WORD.test(tokens[k]) && ++seen === count) return k + 1 < tokens.length && /^\s/.test(tokens[k + 1]) ? k + 2 : k + 1;
  }
  return tokens.length;
}

/** One wording as runs: what stayed, and what it says where the other one says something else. */
function side(ops: Op[], kind: 'del' | 'ins'): Piece[] {
  const pieces: Piece[] = [];
  const add = (text: string, as: Piece['kind']): void => {
    if (!text) return;
    const last = pieces[pieces.length - 1];
    if (last?.kind === as && as !== 'gap') last.text += text;
    else pieces.push({ text, kind: as });
  };
  for (const op of ops) {
    if (!('same' in op)) {
      add(op[kind].join(''), 'changed');
      continue;
    }
    for (const token of op.same) {
      if (token === GAP) add('…', 'gap');
      else add(token, 'same');
    }
  }
  return pieces;
}
