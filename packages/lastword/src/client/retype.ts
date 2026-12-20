/**
 * The copy a person types into, text by text: data in it made impossible to type into, and what was retyped
 * told apart from what was not. Nothing here knows about edits or the hub; `Session` decides what each
 * text is and what becomes of what was typed.
 */

import type { Resolution, TextPart } from '../shared/protocol.js';
import { LOCKED_ATTR, type Layout, normalize } from './dom.js';

/** One stretch of a text node that mixes written words with data. */
interface Piece {
  /** The text as the framework rendered it. */
  text: string;
  /** The text the page showed when editing began. */
  shown: string;
  /** For data: the element that holds it locked in the copy. Words written in the code have none. */
  lock?: HTMLElement;
}

/** One text node of the block being edited, and what stands for it in the copy. */
export interface Atom {
  original: Text;
  /** What the framework rendered: the text as it is in source. */
  truth: string;
  /** What the page showed when editing began, which may be an edit not yet in source. */
  shown: string;
  /** The copy's node. Null once it has been split into pieces. */
  copy: Text | null;
  /** The node of the copy that is never typed into. Null once it has been split into pieces. */
  pristine: Text | null;
  /** `fixed` is typed into freely, `data` is locked whole, `mixed` is split into pieces. */
  kind: 'fixed' | 'data' | 'mixed';
  /** For data: the element that holds the whole text locked in the copy. */
  lock?: HTMLElement;
  pieces?: Piece[];
}

/** A text that was retyped, and what it reads now. */
export interface Change {
  atom: Atom;
  after: string;
}

/**
 * The texts of a block, run by run, each with what stands for it in the copy that is typed into and in the
 * copy that is never typed into, which is made to read as the source does. `truthOf` says what the framework
 * rendered into a text. Null when the copy does not line up with the block, and is compared as a whole.
 */
export function atomsOf(block: Layout, copy: Layout, pristine: Layout, truthOf: (node: Text) => string): Atom[][] | null {
  const aligned = block.runs.length === copy.runs.length && block.runs.every((run, i) => run.length === copy.runs[i].length);
  if (!aligned) return null;
  const runs: Atom[][] = [];
  block.runs.forEach((run, i) => {
    if (!block.visible[i]) return;
    runs.push(
      run.map((node, j): Atom => {
        const text = node as Text;
        const truth = truthOf(text);
        const twin = pristine.runs[i][j] as Text;
        twin.data = truth;
        return { original: text, truth, shown: text.data, copy: copy.runs[i][j] as Text, pristine: twin, kind: 'fixed' };
      }),
    );
  });
  return runs;
}

/**
 * Makes what the hub says is data in a text of the copy impossible to type into. Returns whether anything
 * was locked: a text of written words is left as it is.
 */
export function lockAtom(atom: Atom, resolution: Resolution): boolean {
  if (resolution.kind === 'data') {
    lockWhole(atom, 'data');
    return true;
  }
  if (resolution.kind === 'mixed') {
    if (!lockParts(atom, resolution.parts)) lockWhole(atom, 'mixed');
    return true;
  }
  return false;
}

function makeLock(kind: 'data' | 'mixed'): HTMLElement {
  const lock = document.createElement('span');
  lock.setAttribute(LOCKED_ATTR, kind);
  lock.contentEditable = 'false';
  return lock;
}

/** Wraps a whole text of the copy so it cannot be typed into. */
function lockWhole(atom: Atom, kind: 'data' | 'mixed'): void {
  const wrap = (text: Text): HTMLElement => {
    const lock = makeLock(kind);
    text.replaceWith(lock);
    lock.append(text);
    return lock;
  };
  if (!atom.copy) return;
  if (atom.copy.data !== atom.shown) atom.copy.data = atom.shown;
  atom.lock = wrap(atom.copy);
  if (atom.pristine) wrap(atom.pristine);
  atom.kind = 'data';
}

/**
 * Splits a text of the copy into the words that are written in the code, which
 * stay editable, and the data between them, which is locked. Returns false when
 * the parts do not add up to the text.
 */
function lockParts(atom: Atom, parts: TextPart[]): boolean {
  if (!atom.copy) return false;
  const trimmed = atom.truth.trim();
  if (parts.map((part) => part.text).join('') !== trimmed || !parts.some((part) => part.fixed)) return false;
  const lead = atom.truth.slice(0, atom.truth.indexOf(trimmed));
  const trail = atom.truth.slice(lead.length + trimmed.length);
  const pieces = parts.map((part) => ({ ...part }));
  if (lead) {
    if (pieces[0].fixed) pieces[0].text = lead + pieces[0].text;
    else pieces.unshift({ text: lead, fixed: true });
  }
  if (trail) {
    const last = pieces[pieces.length - 1];
    if (last.fixed) last.text += trail;
    else pieces.push({ text: trail, fixed: true });
  }

  const shown = atom.shown === atom.truth ? pieces.map((piece) => piece.text) : splitByData(atom.shown, pieces);
  if (!shown) return false;

  const build = (target: Text, texts: string[]): (HTMLElement | undefined)[] => {
    const nodes: Node[] = [];
    const locks = pieces.map((piece, index) => {
      if (piece.fixed) {
        nodes.push(document.createTextNode(texts[index]));
        return undefined;
      }
      const lock = makeLock('data');
      lock.textContent = piece.text;
      nodes.push(lock);
      return lock;
    });
    target.replaceWith(...nodes);
    return locks;
  };
  const locks = build(atom.copy, shown);
  if (atom.pristine) build(atom.pristine, pieces.map((piece) => piece.text));
  atom.pieces = pieces.map((piece, index) => ({ text: piece.text, shown: shown[index], lock: locks[index] }));
  atom.copy = null;
  atom.pristine = null;
  atom.kind = 'mixed';
  return true;
}

/** Finds what each piece of a mixed text shows now, given that the data in it has not changed. */
function splitByData(shown: string, pieces: TextPart[]): string[] | null {
  const result: string[] = [];
  let position = 0;
  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i];
    if (!piece.fixed) {
      if (!shown.startsWith(piece.text, position)) return null;
      result.push(piece.text);
      position += piece.text.length;
      continue;
    }
    const next = pieces.slice(i + 1).find((other) => !other.fixed);
    const end = next ? shown.indexOf(next.text, position) : shown.length;
    if (end < 0) return null;
    result.push(shown.slice(position, end));
    position = end;
  }
  return result;
}

/** Takes the locks out of a copy again, leaving their words in its text. */
export function unlock(root: Element): void {
  for (const locked of [...root.querySelectorAll(`[${LOCKED_ATTR}]`)]) locked.replaceWith(...locked.childNodes);
  root.normalize();
}

/** What a run of the block holds, in order: locked data, or a text (or a piece of one, `piece` ≥ 0) that can be typed into. */
type Token = { lock: HTMLElement; text: string } | { atom: Atom; piece: number; shown: string };

/**
 * Compares the copy with the block it was made from, text run by text run.
 * `runs` are the block's runs as editing began, `layout` the copy as it is now.
 * Returns the texts that were retyped, or null when the change cannot be told
 * as retyped texts and has to be handed over as a changed block.
 */
export function textChanges(runs: Atom[][] | null, layout: Layout): Change[] | null {
  const now = layout.runs.filter((_, index) => layout.visible[index]);
  if (!runs || now.length !== runs.length) return null;
  const changes: Change[] = [];

  for (let i = 0; i < now.length; i++) {
    const tokens: Token[] = [];
    for (const atom of runs[i]) {
      if (atom.kind === 'data') {
        if (!atom.lock) return null;
        tokens.push({ lock: atom.lock, text: atom.truth });
      } else if (atom.kind === 'mixed' && atom.pieces) {
        atom.pieces.forEach((piece, index) =>
          tokens.push(piece.lock ? { lock: piece.lock, text: piece.text } : { atom, piece: index, shown: piece.shown }),
        );
      } else {
        tokens.push({ atom, piece: -1, shown: atom.shown });
      }
    }

    // What the copy holds now: typed text between the locks.
    const typed: string[] = [''];
    const locks: HTMLElement[] = [];
    for (const item of now[i]) {
      if (item instanceof HTMLElement) {
        locks.push(item);
        typed.push('');
      } else {
        typed[typed.length - 1] += item.data;
      }
    }
    const expected = tokens.filter((token): token is { lock: HTMLElement; text: string } => 'lock' in token);
    if (locks.length !== expected.length) return null;
    if (locks.some((lock, index) => lock !== expected[index].lock || lock.textContent !== expected[index].text)) return null;

    const stretches: Exclude<Token, { lock: HTMLElement }>[][] = [[]];
    for (const token of tokens) {
      if ('lock' in token) stretches.push([]);
      else stretches[stretches.length - 1].push(token);
    }

    const retyped = new Map<Atom, Map<number, string>>();
    for (let k = 0; k < typed.length; k++) {
      // The browser types a no-break space where a plain one would collapse; the block's text has plain ones.
      const text = typed[k].replace(/ /g, ' ');
      const stretch = stretches[k];
      if (normalize(text) === normalize(stretch.map((token) => token.shown).join(''))) continue;
      // Words typed where none were, or across two separate texts, or a text emptied out.
      if (stretch.length !== 1 || !normalize(text)) return null;
      const token = stretch[0];
      const pieces = retyped.get(token.atom) ?? new Map<number, string>();
      pieces.set(token.piece, token.piece < 0 ? text : keepEdgeSpace(token.shown, text));
      retyped.set(token.atom, pieces);
    }
    for (const [atom, pieces] of retyped) {
      const after =
        atom.kind === 'mixed' && atom.pieces
          ? atom.pieces.map((piece, index) => pieces.get(index) ?? (piece.lock ? piece.text : piece.shown)).join('')
          : (pieces.get(-1) ?? atom.shown);
      changes.push({ atom, after });
    }
  }
  return changes;
}

/** Keeps the spaces at the ends of the original text, which join it to its neighbours. */
export function keepEdgeSpace(before: string, typed: string): string {
  const lead = /^\s*/.exec(before)?.[0] ?? '';
  const trail = /\s*$/.exec(before)?.[0] ?? '';
  return lead + typed.trim() + trail;
}
