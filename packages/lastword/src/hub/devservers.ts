import { EventEmitter } from 'node:events';
import type { CodeState, WroteEvent, WroteFile } from '../shared/protocol.js';

/** How many writes are kept, to tell them again to a dev server that was away for a moment, or to a page that missed one. */
const KEPT = 200;

/** A dev server that listens: how it is told, and what it is. */
interface Listener {
  tell(event: WroteEvent): void;
  by: string;
}

/**
 * Tells the dev servers of every file the hub knows was written, the moment it knows: what it wrote itself, and what
 * its own agent wrote. The system may tell a dev server of a changed file seconds late, or never, and until then a
 * page gets the old code, also one that is loaded again. Emits `change` when a page has something new to hear.
 */
export class DevServers extends EventEmitter<{ change: [] }> {
  /** Names this hub's numbers: one that was started again counts from 1 again. */
  readonly run = Date.now().toString(36);
  private number = 0;
  private taken = 0;
  private takenAt = 0;
  private readonly kept: WroteEvent[] = [];
  private readonly listening = new Set<Listener>();
  /** The files of the writes that are told as one, while they are made. */
  private together: Map<string, WroteFile> | null = null;

  /** Files of the project were written, made or taken away. Gives the number of the write, by which a page knows it has it. */
  wrote(files: WroteFile[]): number {
    if (!files.length) return this.number;
    if (this.together) {
      for (const one of files) this.together.set(one.file, bothOf(this.together.get(one.file), one));
      return this.number + 1;
    }
    const event: WroteEvent = { number: ++this.number, files };
    this.send(event);
    return event.number;
  }

  /** Tells all that is written while `work` runs as one write: no page draws what was there in between. */
  asOne<T>(work: () => T): T {
    if (this.together) return work();
    const files = (this.together = new Map());
    try {
      return work();
    } finally {
      this.together = null;
      this.wrote([...files.values()]);
    }
  }

  /** Someone else says that they wrote: an agent session of the person's own. Each dev server finds the files itself. */
  look(): number {
    const event: WroteEvent = { number: ++this.number, files: [], look: true };
    this.send(event);
    return event.number;
  }

  /** Tells of every write after `since` once more, as one write. A dev server hands them on whatever it handed on before. */
  again(since: number): number {
    const files = new Map<string, WroteFile>();
    let look = false;
    for (const event of this.kept) {
      if (event.number <= since) continue;
      look ||= !!event.look;
      for (const one of event.files) files.set(one.file, one);
    }
    if (!files.size && !look) return this.number;
    const event: WroteEvent = { number: ++this.number, files: [...files.values()], again: true, ...(look ? { look } : {}) };
    this.send(event);
    return event.number;
  }

  private send(event: WroteEvent): void {
    this.kept.push(event);
    if (this.kept.length > KEPT) this.kept.shift();
    for (const one of this.listening) one.tell(event);
    // With nobody to tell, the write is taken as soon as it is made: the dev server reads the file when it is asked.
    this.emit('change');
  }

  /**
   * A dev server listens from now on. `since` is the last write it heard of from the hub named `run`: what it missed
   * is told at once. One that knew the hub before this one missed all that this one wrote. Gives what ends the listening.
   */
  listen(tell: (event: WroteEvent) => void, by: string, run?: string, since?: number): () => void {
    const listener: Listener = { tell, by };
    const heard = !run ? this.number : run === this.run ? (since ?? this.number) : 0;
    for (const event of this.kept) if (event.number > heard) tell(event);
    this.listening.add(listener);
    this.emit('change');
    return () => {
      if (this.listening.delete(listener)) this.emit('change');
    };
  }

  /** A dev server says that whoever asks it from now on gets every write up to `number`, and when that began, by its clock. */
  took(number: number, at = Date.now()): void {
    if (!(number > this.taken) || number > this.number) return;
    this.taken = number;
    this.takenAt = at;
    this.emit('change');
  }

  /** What a page is told. */
  state(): CodeState {
    const by = [...this.listening].map((one) => one.by);
    return { run: this.run, written: this.number, taken: this.taken, takenAt: this.takenAt, ago: this.taken ? Math.max(0, Date.now() - this.takenAt) : 0, ...(by.length ? { by: by[0] } : {}) };
  }
}

/** What two writes of one file are together: a file that was taken away and put there again was changed. */
function bothOf(first: WroteFile | undefined, then: WroteFile): WroteFile {
  if (!first) return then;
  const event = then.event === 'unlink' ? 'unlink' : first.event === 'add' ? 'add' : undefined;
  return { file: then.file, ...(event ? { event } : {}) };
}
