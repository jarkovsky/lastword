import { parseStrict } from '../core/ast.js';
import { treeOf, undeclared } from '../core/tree.js';
import { type Uses, broughtBy, isScript, usedBy } from './names.js';

/** A file just before a note changed the code, as it is now, and as it would be without the note. */
export interface Moments {
  file: string;
  before: string | null;
  now: string | null;
  then: string | null;
}

/**
 * The file that would be left with something it needs from the note, when the note's changes are taken out: a name that
 * is used by what was changed since, and that only the note brought. Such a change is made on top of the note, though
 * neither was written in the lines of the other. Undefined when there is none.
 *
 * `touched` gives the other files that were changed since, by someone who told nobody. Where it is not known what one
 * held before, any use in it counts. They are asked for only when a name goes with the note.
 */
export function leftWanting(files: Moments[], touched: () => Moments[] = () => []): string | undefined {
  const gone = new Set<string>();
  let unread: string | undefined;
  for (const { file, now, then } of files) {
    if (now === then) continue;
    const names = goneFrom(file, now, then);
    if (!names) unread ??= file;
    for (const name of names ?? []) gone.add(name);
  }
  const all = [...files, ...(gone.size || unread ? touched() : [])].filter(({ before, then }) => then !== null && then !== before);
  // What the note brought in a file that cannot be read is not known, nor whether anything uses it.
  if (unread && all.length) return unread;
  return all.find((one) => usesOne(one, gone) || lacksOne(one))?.file;
}

/** The names a file has now and not without the note, or null when that is not known. What was in something that goes with the note goes by the name of that. */
function goneFrom(file: string, now: string | null, then: string | null): string[] | null {
  const [is, left] = [broughtBy(file, now), broughtBy(file, then)];
  if (!is || !left) return null;
  return [...is].flatMap(([holder, names]) => (left.has(holder) ? [...names].filter((name) => !left.get(holder)!.has(name)) : []));
}

/** Whether a change that stays uses one of these names: one that was in the file as often before the note is no use of what the note brought. */
function usesOne({ file, before, then }: Moments, gone: Set<string>): boolean {
  // Most files hold none of the words. They need not be read closer.
  const near = [...gone].filter((name) => then!.includes(wordOf(name)));
  if (!near.length) return false;
  const [was, is] = [usedBy(file, before), usedBy(file, then)];
  return near.some((name) => times(is, name) > times(was, name));
}

/** The word a name is written with. */
const wordOf = (name: string): string => name.slice(name.search(/[:.](?!.*[:.])/) + 1);
const times = (uses: Uses, name: string): number => (uses.get(name) ?? 0) + (uses.get(`any:${wordOf(name)}`) ?? 0);

/** Whether a script that the note changed would use a name that nothing in it declares any more. */
function lacksOne({ file, before, now, then }: Moments): boolean {
  if (!isScript(file) || then === now) return false;
  const lacks = wants(file, then!);
  if (!lacks) return true;
  const known = [now, before].map((text) => (text === null ? null : wants(file, text)));
  return [...lacks].some((name) => known.every((names) => !names?.has(name)));
}

/** The names a script uses that nothing in it declares, or null when it cannot be read. */
function wants(file: string, text: string): Set<string> | null {
  const program = parseStrict(text, file);
  return program && undeclared(treeOf(program, file));
}
