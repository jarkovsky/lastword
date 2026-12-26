import { parseStrict } from '../core/ast.js';
import { treeOf, undeclared } from '../core/tree.js';

/** A file just before a note changed the code, as it is now, and as it would be without the note. */
export interface Moments {
  file: string;
  before: string | null;
  now: string | null;
  then: string | null;
}

const SCRIPT = /\.[cm]?[jt]sx?$/;
const STYLES = /\.(css|scss|sass|less|pcss|postcss|styl)$/;

/**
 * The file that would be left with something it needs from the note, when the note's changes are taken out: a name that
 * is used by what was changed since, and that only the note brought. Such a change is made on top of the note, though
 * neither was written in the lines of the other. Undefined when there is none.
 */
export function leftWanting(files: Moments[]): string | undefined {
  const gone = files.flatMap(({ file, now, then }) => (now === then ? [] : [...namesOf(file, now)].filter((name) => !namesOf(file, then).has(name))));
  return files.find(({ file, before, now, then }) => {
    if (then === null || then === before) return false;
    // It was there before the note, or came with a change that stays: only the second is a use of what the note brought.
    if (gone.some((name) => holdsWord(then, name) && !holdsWord(before ?? '', name))) return true;
    if (!SCRIPT.test(file) || then === now) return false;
    const lacks = wants(file, then);
    if (!lacks) return true;
    const known = [now, before].map((text) => (text === null ? null : wants(file, text)));
    return [...lacks].some((name) => known.every((names) => !names?.has(name)));
  })?.file;
}

/** The names that other files may use of this one: what a script exports, and what a stylesheet names. */
function namesOf(file: string, text: string | null): Set<string> {
  if (text === null) return new Set();
  const found = (pattern: RegExp): string[] => [...text.matchAll(pattern)].flatMap((match) => match.slice(1).filter(Boolean));
  if (STYLES.test(file)) return new Set(found(/[.#](-?[A-Za-z_][\w-]*)|(--[\w-]+)\s*:|@(?:keyframes|layer|container|mixin|function)\s+([\w-]+)|([$@][\w-]+)\s*:/g));
  if (!SCRIPT.test(file)) return new Set();
  const listed = found(/\bexport\s*(?:type\s*)?\{([^}]*)\}/g).flatMap((names) => names.split(',').map((name) => name.trim().split(/\s+/).at(-1)!));
  const declared = found(/\bexport\s+(?:default\s+|declare\s+|abstract\s+|async\s+)*(?:function\s*\*?|class|const|let|var|enum|type|interface)\s+([\w$]+)/g);
  // A default export is brought in under any name, most often that of its file.
  const [folder, base] = file.replace(SCRIPT, '').split('/').slice(-2);
  return new Set([...listed.filter(Boolean), ...declared, base === 'index' ? folder : (base ?? folder)]);
}

function holdsWord(text: string, word: string): boolean {
  return new RegExp(`(?<![\\w$-])${word.replace(/[$]/g, '\\$&')}(?![\\w$-])`).test(text);
}

/** The names a script uses that nothing in it declares, or null when it cannot be read. */
function wants(file: string, text: string): Set<string> | null {
  const program = parseStrict(text, file);
  return program && undeclared(treeOf(program, file));
}
