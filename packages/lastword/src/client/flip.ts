import { type Edit, inRound } from '../shared/protocol.js';
import type { Editor } from './editor.js';
import { pictured } from './status.js';

/**
 * Which version of a note is on show over its element, as its picture. The original is the element itself, or its
 * picture from before the note while the code may hold a version. The element keeps its place under either.
 */
export class Flip {
  private on: { id: string; number: number } | null = null;
  /** Whether the original is on show for a moment, in place of that version. */
  private looking = false;

  constructor(private readonly editor: Editor) {}

  /** The version of a note that is on show: 0 when none is, or the original. */
  of(id: string): number {
    return this.on?.id === id ? this.on.number : 0;
  }

  /** What the page shows of a note now: the version on show, or 0 while the original is looked at for a moment. */
  seen(id: string): number {
    return this.looking ? 0 : this.of(id);
  }

  show(edit: Edit, number: number): void {
    this.on = { id: edit.id, number };
    this.draw(edit);
  }

  /** Shows the original in place of the version on show, or that version again. */
  look(original: boolean): void {
    this.looking = original && !!this.on;
    this.update();
  }

  /** The next or the previous version there is to look at, if there is one that way. */
  next(edit: Edit, by: 1 | -1): number | undefined {
    const numbers = [0, ...pictured(edit)];
    return numbers[numbers.indexOf(this.of(edit.id)) + by];
  }

  /** The room of the element and every picture of it, so that a card kept clear of it stays put whichever is on show. */
  room(edit: Edit, box: DOMRect): DOMRect {
    const { session } = this.editor;
    const looks = [session.looks.of(edit), ...pictured(edit).map((number) => session.looks.ofVersion(edit, number))].filter((look) => !!look);
    // Each is laid on the element's top left corner, at its own size.
    return new DOMRect(box.left, box.top, Math.max(box.width, ...looks.map((look) => look.width)), Math.max(box.height, ...looks.map((look) => look.height)));
  }

  /** Takes what is on show away: the page shows the element as it is. */
  clear(): void {
    this.looking = false;
    if (!this.on) return;
    this.on = null;
    this.editor.peek.showBefore(null);
  }

  /** Draws what is on show again once the note has changed: a picture that has come, or one that is no more. */
  update(): void {
    if (!this.on) return;
    const { id, number } = this.on;
    const edit = this.editor.session.edits.get(id);
    if (!edit || !inRound(edit) || (number && !pictured(edit).includes(number))) return this.clear();
    this.draw(edit);
  }

  private draw(edit: Edit): void {
    const { peek, session } = this.editor;
    const number = this.seen(edit.id);
    const live = edit.versions?.live;
    // The version in the code is the element itself, to try.
    if (number) return void peek.showBefore(number === live ? null : session.looks.version(edit, number), true);
    peek.showBefore(edit.status !== 'landed' || live ? session.looks.original(edit) : null, true);
  }
}
