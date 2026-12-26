import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Look, MOST_VERSIONS } from '../shared/protocol.js';

/** How each note's element looked before the note, and how each of its versions looked, by number. For the page alone. */
export class Looks {
  private readonly dir: string;

  constructor(root: string) {
    this.dir = join(root, '.lastword', 'looks');
  }

  /** Removes the pictures of notes that are gone. */
  sweep(has: (id: string) => boolean): void {
    try {
      for (const name of readdirSync(this.dir)) if (!has(name.replace(/(\.\d)?\.json$/, ''))) rmSync(join(this.dir, name), { force: true });
    } catch {
      // No pictures yet.
    }
  }

  /** Removes the pictures of a note and its versions. */
  forget(id: string): void {
    for (let version = 0; version <= MOST_VERSIONS; version++) {
      const file = this.file(id, version);
      if (file) rmSync(file, { force: true });
    }
  }

  read(id: string, version: number): Look | null {
    try {
      return JSON.parse(readFileSync(this.file(id, version) ?? '', 'utf8')) as Look;
    } catch {
      return null;
    }
  }

  /** Keeps a picture. False when it is none, or cannot be written. */
  write(id: string, version: number, look: Look): boolean {
    const file = this.file(id, version);
    if (!file || typeof look?.html !== 'string' || typeof look.mark !== 'string' || !(look.width > 0) || !(look.height > 0)) return false;
    const { html, width, height, mark, moves, place, index, of } = look;
    const kept: Look = {
      html, width, height, mark,
      ...(typeof moves === 'string' ? { moves: moves.slice(0, 40) } : {}),
      ...(Array.isArray(place) && place.length === 3 && place.every(Number.isInteger) ? { place } : {}),
      ...(Number.isInteger(index) && Number.isInteger(of) ? { index, of } : {}),
    };
    try {
      mkdirSync(this.dir, { recursive: true });
      writeFileSync(file, JSON.stringify(kept));
      return true;
    } catch {
      return false;
    }
  }

  private file(id: string, version: number): string | null {
    return /^[\w-]{1,80}$/.test(id) ? join(this.dir, version ? `${id}.${version}.json` : `${id}.json`) : null;
  }
}
