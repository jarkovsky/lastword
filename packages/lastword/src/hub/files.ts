import { randomBytes } from 'node:crypto';
import { type Stats, chmodSync, constants, copyFileSync, linkSync, lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

/** How large a file may be and still be kept whole. */
export const MAX_FILE = 1024 * 1024;

/**
 * A file's bytes; null when there is nothing there, undefined when it is no plain file, or too large to keep.
 * A file with a second name counts as none unless `linked`: replaced, it would keep the old bytes under that name.
 */
export function bytesAt(path: string, linked = false): Buffer | null | undefined {
  try {
    const stat = lstatSync(path);
    return stat.isFile() && stat.size <= MAX_FILE && (linked || stat.nlink < 2) ? readFileSync(path) : undefined;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? null : undefined;
  }
}

/** Whether what `bytesAt` found is exactly this text, or, for null, no file. */
export const holds = (found: Buffer | null | undefined, text: string | null): boolean => (text === null ? found === null : !!found?.equals(Buffer.from(text)));

/** What is at a path, if anything is. */
export function statOf(path: string): Stats | undefined {
  try {
    return lstatSync(path);
  } catch {
    return undefined;
  }
}

/** A name beside a file that only Last Word uses, for what is to replace the file or what it held. */
export const beside = (path: string): string => join(dirname(path), `.${basename(path)}.lastword-${randomBytes(4).toString('hex')}`);

/** Whether `path` is a name `beside` gave for `target`: nothing else next to a file is ever taken away. */
export const isBeside = (path: unknown, target: string): path is string =>
  typeof path === 'string' && dirname(path) === dirname(target) && basename(path).startsWith(`.${basename(target)}.lastword-`);

/** Writes what is to replace `target` to `temp`, with the mode of the file it replaces. */
export function writeAside(temp: string, target: string, content: string): void {
  writeFileSync(temp, content, { flag: 'wx' });
  const mode = statOf(target)?.mode;
  if (mode !== undefined) chmodSync(temp, mode & 0o7777);
}

/** Replaces a file whole: whatever stops the write, the file holds all it held or all it is to hold. */
export function replaceFile(target: string, content: string): void {
  const temp = beside(target);
  try {
    writeAside(temp, target, content);
    renameSync(temp, target);
  } catch (error) {
    removeFile(temp);
    throw error;
  }
}

/** Keeps what a file holds under a second name; a disk that gives a file only one gets a copy. */
export function keepAside(target: string, backup: string): void {
  try {
    linkSync(target, backup);
  } catch {
    copyFileSync(target, backup, constants.COPYFILE_EXCL);
  }
}

/** Puts a new file where there is none. A link fails when something has come to be there, where a rename would replace it. */
export function putNew(temp: string, target: string): void {
  try {
    linkSync(temp, target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw error;
    renameSync(temp, target);
    return;
  }
  unlinkSync(temp);
}

/** Takes a file away, if it is there. */
export function removeFile(path: string): void {
  try {
    unlinkSync(path);
  } catch {
    // Gone already.
  }
}
