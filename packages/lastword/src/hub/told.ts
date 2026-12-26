import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { FileChange } from './carry.js';
import { openEvents } from './http.js';

/** One file the hub wrote, as a dev server is told of it: made, changed or taken away. */
export interface Told {
  file: string;
  event: 'add' | 'change' | 'unlink';
}

/**
 * Tells the dev servers which files the hub wrote, the moment it has written them. A dev server hears of a file
 * from the system's watcher otherwise, which on some machines reports late or never.
 *
 * A stand-in: how a dev server is told is worked out elsewhere, and this is the least that flipping versions needs.
 */
export class DevServers {
  private readonly listening = new Set<(data: string) => void>();
  /** This run of the hub: the writes of another run are numbered anew. */
  private readonly run = randomBytes(6).toString('hex');
  /** The last writes, each with its number, for a dev server that was not listening when they were made. */
  private kept: { n: number; data: string }[] = [];
  private written = 0;

  /**
   * A dev server opens its stream: it hears of every write from now on, and first of those it missed. It says which
   * it heard last, as `run` and `after`. One that names another run, or none, hears all that are kept: a hub puts
   * code back as it starts, before any dev server has found it.
   */
  open(request: IncomingMessage, response: ServerResponse): void {
    const asked = new URL(request.url ?? '/', 'http://hub').searchParams;
    const after = asked.get('run') === this.run ? Number(asked.get('after')) || 0 : 0;
    const tell = openEvents(request, response, 20_000, () => undefined, () => this.listening.delete(tell));
    // Sent now, so that the dev server knows it is heard from here on: nothing else may be written for a long while.
    response.flushHeaders();
    for (const { n, data } of this.kept) if (n > after) tell(data);
    this.listening.add(tell);
  }

  tell(changes: FileChange[]): void {
    if (!changes.length) return;
    const files = changes.map(({ file, from, to }): Told => ({ file, event: from === null ? 'add' : to === null ? 'unlink' : 'change' }));
    const n = ++this.written;
    const data = JSON.stringify({ run: this.run, n, files });
    this.kept = [...this.kept, { n, data }].slice(-MAX_KEPT);
    for (const tell of this.listening) tell(data);
  }
}

/** How many writes are kept for a dev server that comes back. */
const MAX_KEPT = 200;
