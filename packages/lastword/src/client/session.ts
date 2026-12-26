import { type Edit, type HubState, PAGE_TAG } from '../shared/protocol.js';
import type { HubClient } from './api.js';
import { Code } from './code.js';
import { normalize } from './dom.js';
import { Edits, answer } from './edits.js';
import { Finder, NOTE_WORDS } from './finder.js';
import { Hydration } from './hydration.js';
import { Looks } from './looks.js';
import { Mirrors } from './mirrors.js';
import { Overlay } from './overlay.js';
import { Proof } from './proof.js';
import { type Taken, toUpload } from './record.js';
import { Shots } from './shots.js';
import { Sources } from './sources.js';
import { Typing, newEdit } from './typing.js';

/** A framework writes in bursts: the page is brought in line once for each. */
const BURST_MS = 60;

/** What else a note says, besides its words. */
interface NoteOptions {
  /** The note that is reworded. */
  id?: string;
  /** The words the person had selected, when the note is about those. */
  quote?: string;
  /** How many versions of the element it asks for. */
  versions?: number;
  /** What the person recorded of the page for it. Null takes away the clip it had. */
  clip?: Taken | null;
}

interface SessionHooks {
  /** Something visible changed: edits, statuses, or where they sit on the page. */
  changed(): void;
  notify(message: string): void;
  /** Whether the page can be loaded again now: nothing the person has begun would be lost. */
  mayReload(): boolean;
}

/** The edits, and the page they are made on, kept in step. It holds the parts that do it, which reach each other through it. */
export class Session {
  readonly edits: Edits;
  readonly hydration = new Hydration(this);
  readonly overlay = new Overlay(this);
  readonly finder = new Finder(this);
  readonly sources = new Sources(this);
  readonly mirrors = new Mirrors(this);
  readonly typing = new Typing(this);
  readonly looks = new Looks(this);
  readonly code = new Code(this);
  readonly proof = new Proof(this);
  private readonly shots = new Shots(this);
  private timer = 0;
  private dueAt = Infinity;

  constructor(
    readonly api: HubClient,
    readonly hooks: SessionHooks,
  ) {
    this.edits = new Edits(api, { changed: () => this.refresh(), notify: hooks.notify });
  }

  get state(): HubState {
    return this.edits.state;
  }

  get page(): string {
    return location.pathname;
  }

  /** Edits made on the page that is open now. */
  pageEdits(): Edit[] {
    return this.state.edits.filter((edit) => edit.page === this.page);
  }

  receive(state: HubState): void {
    // A hub that is back may have the pictures it could not give while it was away.
    if (!this.edits.online) this.looks.askAgain();
    this.code.receive(state.code);
    this.edits.receive(state);
    this.refresh();
  }

  setOffline(): void {
    if (!this.edits.online) return;
    this.edits.online = false;
    this.hooks.changed();
  }

  /** Brings the page in line with the edits, and what shows them in line with both. */
  refresh(): void {
    this.finder.lookAgain();
    this.code.keepUp();
    this.proof.update();
    this.shots.update(this.pageEdits());
    this.looks.forget();
    this.finder.forget();
    this.hooks.changed();
  }

  /** The page changed, or more of it may be changed now. Without an edit there is nothing to keep in step with it. */
  pageChanged(): void {
    const { edits, variations } = this.state;
    if (edits.length || variations.length || this.typing.active) this.later(0);
  }

  /** Has `refresh` run once more after a while. Whatever needs it later than something else asks again then. */
  later(ms: number): void {
    const now = Date.now();
    const at = now + Math.max(BURST_MS, ms);
    if (at >= this.dueAt) return;
    this.dueAt = at;
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.dueAt = Infinity;
      this.refresh();
    }, at - now);
  }

  /** Sends what waits, on every page or only the edits named. Returns how many are left for an agent. */
  async send(only?: string[]): Promise<number> {
    this.typing.commit();
    const waiting = await this.edits.waiting(only);
    for (const edit of waiting) this.looks.take(edit);
    return this.edits.send(waiting);
  }

  /** Sends an edit again after it failed. */
  async retry(id: string): Promise<void> {
    const edit = this.edits.get(id);
    if (!edit) return;
    this.looks.take(edit);
    await this.edits.send([edit]);
  }

  /** Throws an edit away and puts the page back. */
  discard(id: string): void {
    this.edits.drop(id);
    this.overlay.release(id, true);
    void this.api.deleteEdit(id).catch(() => undefined);
    this.hooks.changed();
  }

  /** Clears finished edits from the page. The code is not touched. */
  dismiss(ids: string[]): void {
    for (const id of ids) {
      this.edits.drop(id);
      this.overlay.release(id, false);
    }
    this.edits.track(this.api.dismiss(ids).catch(() => undefined));
    this.hooks.changed();
  }

  /** Pins a request in words to an element, or rewords one that is there. Without an element it is a message about the page. */
  setNote(element: HTMLElement | null, note: string, { id, quote, versions, clip }: NoteOptions = {}): string {
    const { edits, finder, overlay, page } = this;
    const previous = id ? edits.get(id) : undefined;
    const block = element && overlay.blockOf(element);
    const fresh = newEdit();
    const edit: Edit = {
      ...fresh,
      id: previous?.id ?? fresh.id,
      createdAt: previous?.createdAt ?? fresh.createdAt,
      kind: 'note',
      page: previous?.page ?? page,
      target: previous?.target ?? (block ? { ...finder.targetOf(block), among: finder.amongOf(block) } : { callers: [], tag: PAGE_TAG }),
      before: previous?.before ?? (block ? finder.wordsIn(block) : ''),
      after: '',
      note,
      quote: previous?.quote ?? (quote ? normalize(quote).slice(0, NOTE_WORDS) : undefined),
      // Asked for: how many. The hub keeps what becomes of them.
      versions: versions && block ? { count: versions, list: [] } : undefined,
      clip: clip === undefined ? previous?.clip : undefined,
    };
    edits.put(edit);
    const upload = clip && toUpload(clip);
    // The clip goes once the note is there to take it.
    edits.save(edit, async () => {
      if (upload) await this.api.saveClip(edit.id, await upload);
      else if (clip === null) await this.api.removeClip(edit.id);
    });
    this.hooks.changed();
    return edit.id;
  }

  /** Answers what the agent made of a note with another request, such as "even lighter". */
  async follow(id: string, note: string, clip?: Taken): Promise<void> {
    const { edits, finder } = this;
    const edit = edits.get(id);
    if (!edit || !note.trim()) return;
    // The agent may have given the element other words, and it is found by its words.
    const block = edit.page === this.page ? finder.blockOf(edit) : null;
    const shows = block ? finder.wordsIn(block) : undefined;
    const next = answer(edit, { note: note.trim(), undo: undefined, before: shows ?? edit.before });
    await edits.change([next], 'Could not send.', async () => this.api.follow(id, note.trim(), shows, clip && (await toUpload(clip))));
  }
}
