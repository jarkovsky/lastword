import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Places } from './carry.js';
import { removeFile, replaceFile } from './files.js';
import type { Wrote } from './record.js';

/**
 * What the project's code was before a version of a note went into it, on disk before the version is. So a hub that is
 * killed at any moment leaves behind all that is needed to put the code back.
 */
export const LIVE_FILE = '.lastword/live.json';

/** A version of a note that the code holds: its files, whole, before and after. */
export interface InCode {
  id: string;
  number: number;
  wrote: Wrote;
}

export interface LiveRecord {
  /** The version that is in, or about to be. */
  into: InCode;
  /** The one it takes the place of, which is in until the write is done. */
  out?: InCode;
  /** Where each note was pinned in the code without a version, by the note's id. */
  places: Record<string, Places>;
}

/** Says whether the record is on disk. Without it, no version may go into the code. */
export function saveLive(root: string, record: LiveRecord): boolean {
  try {
    replaceFile(join(root, LIVE_FILE), JSON.stringify(record));
    return true;
  } catch {
    return false;
  }
}

export const dropLive = (root: string): void => removeFile(join(root, LIVE_FILE));

/** What a hub before this one left, or null when no version was in the code as it ended. */
export function readLive(root: string): LiveRecord | null {
  try {
    const { into, out, places } = JSON.parse(readFileSync(join(root, LIVE_FILE), 'utf8')) as LiveRecord;
    return Array.isArray(into.wrote.files) ? { into, ...(out ? { out } : {}), places } : null;
  } catch {
    return null;
  }
}
