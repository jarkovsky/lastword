import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join, sep } from 'node:path';
import { parseStrict, walk } from '../core/ast.js';
import type { ProjectIndex } from '../core/project.js';
import { parseStamp } from '../core/stamp.js';
import { rewriteText } from '../core/write.js';
import type { Edit, SourceRange } from '../shared/protocol.js';
import type { FileChange } from './carry.js';
import { replaceFile } from './files.js';

/**
 * Writes a retyped text straight into the file it comes from, when there is no
 * doubt about where that is. This is the one place where Last Word changes a
 * source file by itself; everything it is not sure of goes to an agent instead.
 *
 * Each refusal gives its reason in the dev server's words. `shared/why.ts` turns them into
 * what a person reads by how they begin, so a reason keeps its wording.
 */

/** What became of one edit: the change made to its file, and on which line, or why there was none. */
export type Written = { written: true; change: FileChange; line: number } | { written: false; why: string };

/** Files that repeat a page's words without being where the page gets them. */
export const NOT_THE_SOURCE = /(^|\/)(__tests__|__mocks__|__snapshots__|tests?|e2e|cypress|playwright|fixtures|stories)\/|\.(test|spec|stories|story|cy|e2e)\.[cm]?[jt]sx?$/;

const skip = (why: string): Written => ({ written: false, why });

const MOVED_ON = 'the code has moved on since the page was rendered';

/** Where each element of a file starts, as stamps name them, or null when the file does not parse. */
function elementsAt(code: string, file: string): string | null {
  const program = parseStrict(code, file);
  if (!program) return null;
  const starts: string[] = [];
  walk(program, (node) => {
    if (node.type === 'JSXOpeningElement') starts.push(`${node.loc.start.line}:${node.loc.start.column}`);
  });
  return starts.join(' ');
}

/**
 * Where an edit goes. `fromStamps` when the page's stamps led to it beyond the words written in an element:
 * by following the code from them, or to a fixed prop of the component the page named first.
 */
export interface Place {
  source: SourceRange;
  guessed: boolean;
  fromStamps?: boolean;
}

/**
 * Where a text edit would be written, or why it is left to an agent.
 * @param around the local packages the project uses, read when a place is found by its words alone
 * @param stampsFrom when the page's stamps were last known to name the code as it was: when the edit was
 *   last saved, or, for an edit that puts another back, when that one landed
 */
export function placeFor(
  index: ProjectIndex,
  edit: Edit,
  around?: () => ProjectIndex[],
  stampsFrom = edit.updatedAt,
): Place | { why: string } {
  if (edit.kind !== 'text') return { why: 'only a retyped text is written directly' };
  if (!edit.after.trim()) return { why: 'the text was emptied' };
  const found = index.resolve({ text: edit.before, parent: edit.target.parent, callers: edit.target.callers });
  if (found.kind !== 'literal') return { why: `the text is not written in one known place (${found.kind})` };

  const parent = edit.target.parent ? index.element(edit.target.parent) : null;
  // The page's element and the one the code has at that place must be the same kind of element.
  if (parent && /^[a-z][a-z0-9]*$/.test(parent.tag) && parent.tag !== edit.target.tag) {
    return { why: MOVED_ON };
  }
  // Followed from the places the page named when the edit was made, or a prop of one: a file changed since may
  // hold other code there.
  const prop = found.confidence === 'exact' && found.attribute !== undefined;
  const fromStamps = found.confidence === 'traced' || prop;
  if (fromStamps) {
    const stamps = [edit.target.parent, ...edit.target.callers].map((stamp) => (stamp ? parseStamp(stamp) : null));
    if (stamps.some((stamp) => stamp && Math.floor(index.modifiedAt(stamp.file) ?? 0) > stampsFrom)) {
      return { why: MOVED_ON };
    }
  }
  // A component that shows a prop may be a shared package's, which can show words of its own: the page does not
  // say which of the two it shows.
  if (prop && around?.().some((other) => other.count(edit.before) > 0)) return { why: 'a package the project uses holds the same words' };
  // Found through the element that shows it: what else holds the same words does not matter.
  if (found.confidence === 'exact' || found.confidence === 'traced') return { source: found.source, guessed: false, fromStamps };

  // Found by its words alone: the one place in the project that holds them.
  if (NOT_THE_SOURCE.test(found.source.file)) return { why: 'the only match is in a test or a story' };
  // An element whose text is all written out, none of it matching, did not get this text from a variable.
  if (parent && !parent.children.some((child) => child.kind === 'expression')) {
    return { why: 'the element that shows the text does not take it from elsewhere' };
  }
  // A shared component's own words reach the page as well, and they are written in its package, not here.
  if (around?.().some((other) => other.count(edit.before) > 0)) return { why: 'a package the project uses holds the same words' };
  return { source: found.source, guessed: true };
}

/**
 * Writes one edit. The index must have been refreshed since the files last changed;
 * it is refreshed again here after a write, so that the next edit sees this one.
 * @param placed where `placeFor` put the edit before other edits sent with it were written.
 *   The page named its places before any of them, and a write that changes how many lines a
 *   text takes moves what comes after it. Left out, the edit is placed here, with no packages around.
 */
export function writeDirect(index: ProjectIndex, edit: Edit, placed?: Place): Written {
  try {
    const place = placed ?? placeFor(index, edit);
    if ('why' in place) return skip(place.why);
    const { source, guessed } = place;

    const root = realpathSync(index.root);
    const path = join(index.root, source.file);
    const stat = lstatSync(path);
    // A file with a second name would keep the old words under it when this one is replaced.
    if (!stat.isFile() || stat.nlink > 1) return skip('not a plain file');
    const real = realpathSync(path);
    if (!real.startsWith(root + sep)) return skip('the file is outside the project');

    const bytes = readFileSync(real);
    const code = bytes.toString('utf8');
    // A file in another encoding would not come back the same.
    if (!Buffer.from(code, 'utf8').equals(bytes)) return skip('the file is not UTF-8');

    const result = rewriteText(code, source.file, source, edit.before, edit.after, guessed);
    if (!result.ok) return skip(result.why);
    // An edit keeps the page's stamps to be put back with, and they name the line and column of
    // elements: a place found through them must leave every element where it was.
    if (place.fromStamps && elementsAt(result.code, source.file) !== elementsAt(code, source.file)) {
      return skip('the new text would move elements of the page in the code');
    }
    replaceFile(real, result.code);
    index.refresh(true);
    return { written: true, change: { file: source.file, from: code, to: result.code }, line: source.line };
  } catch (error) {
    return skip(`the file could not be changed: ${String(error)}`);
  }
}
