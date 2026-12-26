import { existsSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';

/** A file's path from a folder, with forward slashes, or null when it is not in that folder. */
export function pathWithin(folder: string, file: string): string | null {
  const path = relative(folder, file);
  return !path || path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path) ? null : path.split(sep).join('/');
}

/** Where a package is installed, looked for as Node does: in the `node_modules` of a folder, then of each folder above it. */
export function installedAt(from: string, name: string): string | null {
  for (let folder = from; ; folder = dirname(folder)) {
    const path = join(folder, 'node_modules', name);
    if (existsSync(path)) return path;
    if (folder === dirname(folder)) return null;
  }
}
