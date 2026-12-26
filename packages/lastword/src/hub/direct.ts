import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join, sep } from 'node:path';
import type { ProjectIndex } from '../core/project.js';
import { parseStamp } from '../core/stamp.js';
import { rewriteText } from '../core/write.js';
import type { Edit, SourceRange } from '../shared/protocol.js';
import type { TextReason } from '../shared/why.js';
import type { FileChange } from './carry.js';
import { replaceFile } from './files.js';
import type { Swap } from './replace.js';

/** Writes a retyped text into the file it comes from, when there is no doubt about where that is. */

/** What became of one edit: the change made to its file, which words in it, and on which line, or why there was none. */
export type Written = { written: true; change: FileChange; words: Swap; line: number } | { written: false; why: TextReason };

/** Files that repeat a page's words without being where the page gets them. */
export const NOT_THE_SOURCE = /(^|\/)(__tests__|__mocks__|__snapshots__|tests?|e2e|cypress|playwright|fixtures|stories)\/|\.(test|spec|stories|story|cy|e2e)\.[cm]?[jt]sx?$/;

const skip = (why: TextReason): Written => ({ written: false, why });

/** Where an edit goes. */
export interface Place {
  source: SourceRange;
  /** Found by its words alone. */
  guessed: boolean;
  /** Followed from the page's stamps beyond the words written in an element, or to a fixed prop of one. */
  fromStamps?: boolean;
}

/**
 * Where a text edit would be written, or why it is left to an agent. `around` gives the local packages the project uses,
 * and `stampsFrom` is when the page's stamps were last known to name the code as it was.
 */
export function placeFor(
  index: ProjectIndex,
  edit: Edit,
  around?: () => ProjectIndex[],
  stampsFrom = edit.updatedAt,
): Place | { why: TextReason } {
  if (edit.kind !== 'text') return { why: 'across-texts' };
  if (!edit.after.trim()) return { why: 'emptied' };
  const found = index.resolve({ text: edit.before, parent: edit.target.parent, callers: edit.target.callers });
  if (found.kind !== 'literal') return { why: found.kind === 'data' ? 'not-found' : found.kind };

  const parent = edit.target.parent ? index.element(edit.target.parent) : null;
  // The page's element and the one the code has at that place must be the same kind of element.
  if (parent && /^[a-z][a-z0-9]*$/.test(parent.tag) && parent.tag !== edit.target.tag) return { why: 'code-changed' };
  // A file changed since the page named the place may hold other code there.
  const prop = found.confidence === 'exact' && found.attribute !== undefined;
  const fromStamps = found.confidence === 'traced' || prop;
  const named = [edit.target.parent, ...edit.target.callers].flatMap((stamp) => parseStamp(stamp ?? '')?.file ?? []);
  if (fromStamps && named.some((file) => Math.floor(index.modifiedAt(file) ?? 0) > stampsFrom)) return { why: 'code-changed' };
  // A component that shows a prop may be a shared package's, which can show words of its own.
  const inPackage = (): boolean => !!around?.().some((other) => other.count(edit.before) > 0 || other.inJson(edit.before));
  if (prop && inPackage()) return { why: 'in-package' };
  // Found through the element that shows it: what else holds the same words does not matter.
  if (found.confidence === 'exact' || found.confidence === 'traced') return { source: found.source, guessed: false, fromStamps };

  // Found by its words alone: the one place in the project that holds them, as far as its files could be read.
  if (!named.every((file) => index.knows(file))) return { why: 'unread' };
  if (NOT_THE_SOURCE.test(found.source.file)) return { why: 'in-test' };
  // An element whose text is all written out, none of it matching, did not get this text from a variable.
  if (parent && !parent.children.some((child) => child.kind === 'expression')) return { why: 'not-this-element' };
  if (index.inJson(edit.before)) return { why: 'in-json' };
  // A shared component's own words reach the page as well, and they are written in its package, not here.
  if (inPackage()) return { why: 'in-package' };
  return { source: found.source, guessed: true };
}

/** Writes one edit where it was placed, once the file is known to be the project's own and as it was read. */
export function writeDirect(root: string, edit: Edit, { source, guessed, fromStamps }: Place): Written {
  try {
    const path = join(root, source.file);
    const stat = lstatSync(path);
    // A file with a second name would keep the old words under it when this one is replaced.
    if (!stat.isFile() || stat.nlink > 1) return skip('unsafe-file');
    const real = realpathSync(path);
    if (!real.startsWith(realpathSync(root) + sep)) return skip('unsafe-file');

    const bytes = readFileSync(real);
    const code = bytes.toString('utf8');
    // A file in another encoding would not come back the same.
    if (!Buffer.from(code, 'utf8').equals(bytes)) return skip('unsafe-file');

    const result = rewriteText(code, source.file, source, edit.before, edit.after, guessed);
    if (!result.ok) return skip(result.why);
    // The edit is put back by the same stamps, so they must still name every element.
    if (fromStamps && result.moved) return skip('moves-elements');
    // Someone may have saved the file while the new text was checked.
    if (!readFileSync(real).equals(bytes)) return skip('code-changed');
    replaceFile(real, result.code);
    const { start, end } = source;
    const words = { at: start, from: code.slice(start, end), to: result.code.slice(start, end + result.code.length - code.length) };
    return { written: true, change: { file: source.file, from: code, to: result.code }, words, line: source.line };
  } catch {
    return skip('unsafe-file');
  }
}
