import type { TextPart } from '../shared/protocol.js';

/** A template as a text is matched against it, or null for one with too few written words to hold on to. */
type Pattern = { pieces: string[]; whole: RegExp } | null;

/** Kept by the template's parts, which last as long as their file stays the same: every text that is data is tried against every template. */
const patterns = new WeakMap<string[], Pattern>();

function patternOf(quasis: string[]): Pattern {
  const fixed = quasis.map((quasi) => quasi.replace(/\s+/g, ' '));
  if (fixed.join('').trim().length < 2) return null;
  const pieces = [fixed[0].replace(/^ /, ''), ...fixed.slice(1, -1), fixed[fixed.length - 1].replace(/ $/, '')];
  const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return { pieces, whole: new RegExp(`^${pieces.map(escape).join('(.+?)')}$`, 's') };
}

/** Splits a rendered text into the fixed parts of a template, such as `${count} projects`, and the data between them. */
export function matchTemplate(quasis: string[], text: string): TextPart[] | null {
  if (!patterns.has(quasis)) patterns.set(quasis, patternOf(quasis));
  const pattern = patterns.get(quasis)!;
  const match = pattern?.whole.exec(text);
  if (!pattern || !match) return null;
  return pattern.pieces.flatMap((piece, i) => [
    ...(piece ? [{ text: piece, fixed: true }] : []),
    ...(i < pattern.pieces.length - 1 ? [{ text: match[i + 1], fixed: false }] : []),
  ]);
}
