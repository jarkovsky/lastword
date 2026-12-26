import { type Stats, lstatSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';

/** Folders nothing is ever written in, whatever a record says. */
export const NEVER_WRITTEN: ReadonlySet<string> = new Set(['node_modules', '.git', '.lastword']);

/** Where a path from the root is on the disk. */
export const placeIn = (root: string) => (path: string): string => (path ? join(root, ...path.split('/')) : root);

/** A path from the root, with `/` between its parts, or null when it does not lie inside it. */
export function fromRoot(root: string, path: string): string | null {
  const inside = relative(root, isAbsolute(path) ? path : join(root, path));
  return !inside || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside) ? null : inside.split(sep).join('/');
}

/** Whether a path from the root names a place inside it, in no folder that is never written in. */
export function safeName(file: string): boolean {
  return !!file && !isAbsolute(file) && !/[\\\0]/.test(file) && file.split('/').every((part) => part && part !== '.' && part !== '..' && !NEVER_WRITTEN.has(part));
}

/**
 * Whether a path from the root runs through real folders to a plain file, a real folder when `folder`, or nothing.
 * It must be named as the disk names it: where case is ignored, `src/card.tsx` is not taken for `src/Card.tsx`.
 */
export function plainPath(root: string, file: string, folder = false): boolean {
  const parts = file.split('/');
  let at = root;
  for (const [index, part] of parts.entries()) {
    const next = join(at, part);
    let stat: Stats;
    try {
      stat = lstatSync(next);
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'ENOENT' && realPath(at) === at;
    }
    const right = index < parts.length - 1 || folder ? stat.isDirectory() : stat.isFile();
    if (!right) return false;
    at = next;
  }
  return realPath(at) === at;
}

/** A path as the file system names it, or null when there is nothing there. */
export function realPath(path: string): string | null {
  try {
    return realpathSync.native(path);
  } catch {
    return null;
  }
}
