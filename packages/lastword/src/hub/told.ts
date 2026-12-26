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

  /** A dev server opens its stream: it hears of every write from now on. */
  open(request: IncomingMessage, response: ServerResponse): void {
    const tell = openEvents(request, response, 20_000, () => undefined, () => this.listening.delete(tell));
    // Sent now, so that the dev server knows it is heard from here on: nothing else may be written for a long while.
    response.flushHeaders();
    this.listening.add(tell);
  }

  tell(changes: FileChange[]): void {
    if (!changes.length || !this.listening.size) return;
    const files = changes.map(({ file, from, to }): Told => ({ file, event: from === null ? 'add' : to === null ? 'unlink' : 'change' }));
    const data = JSON.stringify({ files });
    for (const tell of this.listening) tell(data);
  }
}
