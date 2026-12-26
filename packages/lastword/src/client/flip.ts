import { type Edit, inRound, offered } from '../shared/protocol.js';
import { UNTOLD_MS } from './code.js';
import type { Editor } from './editor.js';

/** How long a page is given to draw the version that was put in the code. */
const SETTLE_MS = 3000;

/**
 * Which version of a note is on show: the one its code holds, so the page itself shows it, to hover, click and
 * resize. Flipping asks the dev server to put another in its place. Until it has answered, the one asked for counts
 * as on show, so that the card follows the keys at once.
 */
export class Flip {
  /** The version asked for last, while the dev server has not put it in. */
  private wanted: { id: string; number: number } | null = null;
  /** What the dev server last answered, until the state it sends says the same or something newer. */
  private answered: { id: string; number: number; at: number } | null = null;
  /** Whether a version is on its way into the code. */
  asking = false;
  private asked = Promise.resolve();
  /** A version that could not go in because the agent was at work, and whether this page has seen it at work since. */
  private waits: { id: string; number: number; seen: boolean } | null = null;
  /** The person decided about the versions: none is asked for any more. */
  private decided = false;
  /** The write that put the last version in, or took it out, and how many such writes this page asked for. */
  private write: number | undefined;
  writes = 0;
  /** When a version was last asked for, by `performance.now()`. */
  askedAt = -SETTLE_MS;
  /** The notes whose first version was put on show by itself, or whose person flipped. */
  private readonly begun = new Set<string>();
  /** The notes whose card was open before there was a version to look at. */
  private readonly awaited = new Set<string>();
  /** The most room the element has taken on this card, whichever version was on show. */
  private most: { id: string; width: number; height: number } | null = null;

  constructor(private readonly editor: Editor) {}

  /** The version of a note that is on show: 0 is the original. */
  of(id: string): number {
    if (this.wanted?.id === id) return this.wanted.number;
    const edit = this.editor.session.edits.get(id);
    if (!edit?.versions || edit.versions.chosen) return 0;
    if (this.answered?.id === id && edit.updatedAt < this.answered.at) return this.answered.number;
    return edit.versions.live ?? 0;
  }

  /** Whether a version was asked for a moment ago: the page may still be on its way to it. */
  get justAsked(): boolean {
    return this.asking || performance.now() - this.askedAt < SETTLE_MS;
  }

  /** Whether the page shows what was put in the code last for a note. */
  drawn({ code: write }: Edit): boolean {
    const { session } = this.editor;
    if (session.code.shows(write)) return true;
    if (session.code.told) return false;
    const left = this.askedAt + UNTOLD_MS - performance.now();
    if (left > 0) session.later(left);
    return left <= 0;
  }

  /** Whether what the page does not show by now is not there with the version that this page put in the code. */
  sure(edit: Edit): boolean {
    const { code } = this.editor.session;
    // A page that was loaded with the version may still be reading its data.
    if (this.askedAt < 0) return false;
    return code.told ? code.sure(edit.code) : performance.now() - this.askedAt > SETTLE_MS;
  }

  /** Puts a version of a note in the code, in place of the one that is there. 0 takes it out. */
  show(id: string, number: number): void {
    this.begun.add(id);
    this.askedAt = performance.now();
    this.wanted = { id, number };
    this.waits = null;
    if (!this.asking) this.asked = this.ask();
  }

  /**
   * Has the hub do what ends the comparing. The version that is on its way comes first, and those that wait behind it are
   * dropped: after that the hub knows of no versions to show.
   */
  async settle<T>(decide: () => Promise<T>): Promise<T> {
    this.decided = true;
    try {
      await this.asked;
      return await decide();
    } finally {
      this.decided = false;
      this.wanted = null;
    }
  }

  /**
   * Asks for one version at a time, the next only once the page has the one before. Of the keys pressed meanwhile the
   * last counts: a page that is sent more than it can take shows each of them late.
   */
  private async ask(): Promise<void> {
    this.asking = true;
    const { api, session, tab } = this.editor;
    while (this.wanted && !this.decided) {
      await session.code.arrived(this.write);
      if (this.decided) break;
      const { id, number } = this.wanted;
      const answer = await api.showVersion(id, number, tab, session.page).catch(() => null);
      if (answer) {
        this.answered = { id, number: answer.versions?.live ?? 0, at: answer.updatedAt };
        if (answer.code !== this.write) this.writes++;
        this.write = answer.code;
        if (number && answer.versions?.refused?.code === 'agent-at-work') this.waits = { id, number, seen: false };
      }
      if (this.wanted?.id === id && this.wanted.number === number) this.wanted = null;
    }
    this.asking = false;
    session.hooks.changed();
  }

  /** The next or the previous version there is to look at, if there is one that way. */
  next(edit: Edit, by: 1 | -1): number | undefined {
    const numbers = [0, ...offered(edit)];
    return numbers[numbers.indexOf(this.of(edit.id)) + by];
  }

  /** The room the element has taken so far, so that a card kept clear of it moves as little as it can while flipping. */
  room(edit: Edit, box: DOMRect): DOMRect {
    const before = this.most?.id === edit.id ? this.most : { width: 0, height: 0 };
    this.most = { id: edit.id, width: Math.max(before.width, box.width), height: Math.max(before.height, box.height) };
    return new DOMRect(box.left, box.top, this.most.width, this.most.height);
  }

  /** The card closed. The version on show stays in the code. */
  clear(): void {
    this.most = null;
    this.waits = null;
  }

  /** The version the person asked for while the agent was at work, once it is done: it goes in then, if the card is still open. */
  after(edit: Edit | undefined): number | undefined {
    const { waits } = this;
    if (!edit || !waits || waits.id !== edit.id || this.asking) return undefined;
    const { agent, edits } = this.editor.session.state;
    if (agent.own?.running || edits.some((one) => one.status === 'working')) waits.seen = true;
    else if (waits.seen) {
      this.waits = null;
      return waits.number;
    }
    return undefined;
  }

  /**
   * The version to put on show by itself, if there is one: the first that fits, once it comes while the note's card is
   * open. The person asked to see versions, and need not wait for the rest. A card opened on versions that are all there
   * shows the original first.
   */
  first(edit: Edit | undefined): number | undefined {
    if (!edit || !inRound(edit) || this.begun.has(edit.id) || edit.page !== this.editor.session.page) return undefined;
    const [first] = offered(edit);
    const making = edit.status === 'working' && edit.versions.turn === 'make';
    if (!first && making) this.awaited.add(edit.id);
    return !edit.versions.live && (making || (edit.status === 'landed' && this.awaited.has(edit.id))) ? first : undefined;
  }
}
