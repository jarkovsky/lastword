import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Look } from '../shared/protocol.js';

/** How each note's element looked before the note. For the page alone. */
export class Looks {
  private readonly dir: string;

  constructor(root: string) {
    this.dir = join(root, '.lastword', 'looks');
  }

  /** Removes the pictures of notes that are gone. */
  sweep(has: (id: string) => boolean): void {
    try {
      for (const name of readdirSync(this.dir)) if (!has(name.replace(/\.json$/, ''))) rmSync(join(this.dir, name), { force: true });
    } catch {
      // No pictures yet.
    }
  }

  /** Removes the picture of a note. */
  forget(id: string): void {
    const file = this.file(id);
    if (file) rmSync(file, { force: true });
  }

  read(id: string): Look | null {
    try {
      return JSON.parse(readFileSync(this.file(id) ?? '', 'utf8')) as Look;
    } catch {
      return null;
    }
  }

  /** Keeps a picture. False when it is none, or cannot be written. */
  write(id: string, look: Look): boolean {
    const file = this.file(id);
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

  private file(id: string): string | null {
    return /^[\w-]{1,80}$/.test(id) ? join(this.dir, `${id}.json`) : null;
  }
}
