import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Look } from '../shared/protocol.js';

/**
 * The pictures of what notes are pinned to, kept in the project's `.lastword/looks`, one file for each: how a note's
 * element looked when the note was sent, and how each of its versions looked, under the version's number. They are
 * large, so they are kept apart from the state, and they are for the page alone: no agent is handed one.
 */
export class Looks {
  /** The folder they are kept in. */
  private readonly looks: string;

  constructor(root: string) {
    this.looks = join(root, '.lastword', 'looks');
  }

  /** A picture whose note is gone is of no use to anyone. Those of a note's versions carry its number. */
  sweep(has: (id: string) => boolean): void {
    try {
      for (const name of readdirSync(this.looks)) if (!has(name.replace(/(\.\d)?\.json$/, ''))) rmSync(join(this.looks, name), { force: true });
    } catch {
      // No pictures yet.
    }
  }

  /** Removes the pictures of a note: its own, and those of as many versions as it may have had. */
  forget(id: string, versions: number): void {
    for (let version = 0; version <= versions; version++) {
      const file = this.lookFile(id, version);
      if (file) rmSync(file, { force: true });
    }
  }

  /** Where the picture of a note's element is kept: how it looked before the note, or `version` of it. */
  lookFile(id: string, version = 0): string | null {
    return /^[\w-]{1,80}$/.test(id) ? join(this.looks, version ? `${id}.${version}.json` : `${id}.json`) : null;
  }

  /** Keeps the picture of a note's element, or of `version` of it. False when it is no picture, or it cannot be written. */
  write(id: string, version: number, look: Look): boolean {
    const file = this.lookFile(id, version);
    if (!file || typeof look?.html !== 'string' || typeof look.mark !== 'string' || !(look.width > 0) || !(look.height > 0)) return false;
    try {
      mkdirSync(this.looks, { recursive: true });
      const kept: Look = { html: look.html, width: look.width, height: look.height, mark: look.mark, ...(typeof look.moves === 'string' ? { moves: look.moves.slice(0, 40) } : {}) };
      if (Number.isInteger(look.index) && Number.isInteger(look.of)) Object.assign(kept, { index: look.index, of: look.of });
      writeFileSync(file, JSON.stringify(kept));
      return true;
    } catch {
      // The project folder may be read-only: then there is no picture to compare with.
      return false;
    }
  }
}
