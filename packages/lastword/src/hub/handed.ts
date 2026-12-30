import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseStamp } from '../core/stamp.js';
import type { Edit } from '../shared/protocol.js';
import { fromRoot, plainPath, realPath, safeName } from './paths.js';
import { secretLike } from './secrets.js';

/**
 * The files an agent is likely to need to say versions of a note's element, as they are now: where the element and
 * what is around it are written, the components it uses, and the style sheets that name its classes. Handed over with
 * the note, they save the agent the rounds of reading that otherwise come first. It can still read anything else.
 *
 * `first` are files it needs in any case. `before` gives a file that a version in the code changed as it is without that:
 * every version is made from the code without any.
 */

const MAX_EACH = 40_000;
const MAX_ALL = 120_000;
const MAX_SHEETS = 2;
const MAX_COMPONENTS = 3;
/** How many lines of the element are read for the classes and components it names. */
const ELEMENT_LINES = 80;
export const SHEET = /\.(css|scss|sass|less)$/;
const SKIPPED = new Set(['node_modules', '.git', '.lastword', '.next', '.vite', 'dist', 'build', 'out', 'coverage']);
const EXTENSIONS = ['', '.tsx', '.jsx', '.ts', '.js', '/index.tsx', '/index.jsx', '/index.ts', '/index.js'];

export function handedCode(root: string, edit: Edit, first: string[], before: (file: string) => string | null | undefined): Record<string, string> {
  const code: Record<string, string> = {};
  let size = 0;
  // The project itself may be reached through a link. What lies inside it may not.
  const real = realPath(root) ?? root;
  const hand = (named: string): string | null => {
    // A stamp comes from the page, and what an agent said from the agent. Only a file that could be written is handed
    // over: one inside the project, in no folder that is never written in, reached through no link.
    const file = fromRoot(root, named);
    if (file === null || !safeName(file) || !plainPath(real, file) || secretLike(file)) return null;
    if (file in code) return code[file];
    const under = before(file);
    const text = under === undefined ? read(join(root, file)) : under;
    if (text === null || size + text.length > MAX_ALL) return null;
    size += text.length;
    return (code[file] = text);
  };

  for (const file of first) hand(file);
  const places = [edit.target.parent, ...edit.target.callers].flatMap((stamp) => parseStamp(stamp ?? '') ?? []);
  if (!places.length) return code;
  const [{ file, line }] = places;
  const source = hand(file);
  for (const place of places.slice(1, 4)) hand(place.file);
  if (source === null) return code;

  const element = source.split('\n').slice(line - 1, line - 1 + ELEMENT_LINES).join('\n');
  const components = [...new Set([...element.matchAll(/<([A-Z]\w*)/g)].map((found) => found[1]))];
  for (const name of components.slice(0, MAX_COMPONENTS)) {
    const from = new RegExp(`import\\s+(?:[^;]*?\\b${name}\\b[^;]*?)\\s+from\\s+['"](\\.[^'"]+)['"]`).exec(source)?.[1];
    if (!from) continue;
    const base = join(dirname(join(root, file)), from);
    const found = EXTENSIONS.map((extension) => base + extension).find((path) => isFile(path));
    if (found) hand(found);
  }

  const classes = [...new Set([...element.matchAll(/class(?:Name)?=["'`]([^"'`]+)["'`]/g)].flatMap((found) => found[1].split(/\s+/)).filter((name) => /^[\w-]+$/.test(name)))];
  if (!classes.length) return code;
  const names = new RegExp(`\\.(?:${classes.join('|')})(?![\\w-])`, 'g');
  const sheets = [...walk(root)]
    .map((sheet) => ({ sheet, hits: (read(join(root, sheet)) ?? '').match(names)?.length ?? 0 }))
    .filter(({ hits }) => hits > 0)
    .sort((a, b) => b.hits - a.hits);
  for (const { sheet } of sheets.slice(0, MAX_SHEETS)) hand(sheet);
  return code;
}

function read(path: string): string | null {
  try {
    return statSync(path).size <= MAX_EACH ? readFileSync(path, 'utf8') : null;
  } catch {
    return null;
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** The style sheets of the project, by their path from the root. */
function* walk(root: string, dir = '', depth = 0): Generator<string> {
  let entries;
  try {
    entries = readdirSync(join(root, dir), { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const path = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (depth < 8 && !SKIPPED.has(entry.name) && !entry.name.startsWith('.')) yield* walk(root, path, depth + 1);
    } else if (entry.isFile() && SHEET.test(entry.name)) yield path;
  }
}
