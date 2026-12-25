import { randomBytes } from 'node:crypto';
import { chmodSync, constants, copyFileSync, linkSync, lstatSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

/** A name beside a file that only Last Word uses, for what is to replace the file or what it held. */
export const beside = (path: string): string => join(dirname(path), `.${basename(path)}.lastword-${randomBytes(4).toString('hex')}`);

/** Whether `path` is a name `beside` gave for `target`: nothing else next to a file is ever taken away. */
export const isBeside = (path: unknown, target: string): path is string =>
  typeof path === 'string' && dirname(path) === dirname(target) && basename(path).startsWith(`.${basename(target)}.lastword-`);

/** Writes what is to replace `target` to `temp`, with the mode of the file it replaces. */
export function writeAside(temp: string, target: string, content: string): void {
  writeFileSync(temp, content, { flag: 'wx' });
  const mode = modeOf(target);
  if (mode !== undefined) chmodSync(temp, mode);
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

function modeOf(path: string): number | undefined {
  try {
    return lstatSync(path).mode & 0o7777;
  } catch {
    return undefined;
  }
}
