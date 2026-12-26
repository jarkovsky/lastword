import { type Edit, inRound, offered } from '../shared/protocol.js';
import type { Editor } from './editor.js';

/** How long a page is given to draw the version that was put in the code. */
const SETTLE_MS = 3000;
/** The same when nothing tells that it has, as under Turbopack: after that long, what it shows is taken for the version. */
const DRAWN_MS = 1500;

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
  private asking = false;
  /** The write that put the last version in, or took it out. */
  private write: number | undefined;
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
    const left = this.askedAt + DRAWN_MS - performance.now();
    if (left > 0) session.later(left);
    return left <= 0;
  }

  /** Puts a version of a note in the code, in place of the one that is there. 0 takes it out. */
  show(id: string, number: number): void {
    this.begun.add(id);
    this.askedAt = performance.now();
    this.wanted = { id, number };
    void this.ask();
  }

  /**
   * Asks for one version at a time, the next only once the page has the one before. Of the keys pressed meanwhile the
   * last counts: a page that is sent more than it can take shows each of them late.
   */
  private async ask(): Promise<void> {
    if (this.asking) return;
    this.asking = true;
    const { api, session, tab } = this.editor;
    while (this.wanted) {
      await session.code.arrived(this.write);
      const { id, number } = this.wanted;
      const answer = await api.showVersion(id, number, tab, session.page).catch(() => null);
      if (answer) {
        this.answered = { id, number: answer.versions?.live ?? 0, at: answer.updatedAt };
        this.write = answer.code;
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
