import { type Edit, type Versions, offered } from '../shared/protocol.js';
import { type Child, button, glyph, h, titled } from './build.js';
import { LOOK_MS, showsOriginal, stepOf } from './choices.js';
import type { Editor } from './editor.js';
import { whenReleased } from './held.js';
import { apart } from './spots.js';

/** The card of a note whose versions are compared: flipping through them, and what can be done about them. */
export class VersionsCard {
  constructor(private readonly editor: Editor) {}

  /** The buttons of the card. What they do is looked up at the press: it is not drawn again for every change. */
  actions(edit: Edit & { versions: Versions }, discard: HTMLButtonElement): Child[] {
    const { api, session } = this.editor;
    const { id, versions } = edit;
    const grow = h('span', { class: 'grow' });
    const { live } = versions;
    if (edit.status === 'failed') {
      if (!live) return [discard, grow, button('Send again', () => void session.retry(id), 'primary')];
      // The version the dev server could not take out may still be kept: it is what the code holds.
      return [
        titled(button('Use this one', () => this.use(id, live)), `Keep version ${live} in the code as it is now`),
        grow,
        button('Put the code back', () => void session.retry(id), 'primary', [glyph('undo')]),
      ];
    }
    const stop = titled(button('Stop', () => void session.edits.ask(api.recall(id), 'Could not stop it.'), '', [glyph('stop')]), 'No more are made. Those that are there stay to compare');
    if (!offered(edit).length) return [grow, stop];
    return edit.status === 'landed' ? this.choice(edit) : [...this.choice(edit).slice(0, 2), stop];
  }

  /** Use the version on show, or keep the original. */
  private choice({ id }: Edit & { versions: Versions }): Child[] {
    const { api, flip } = this.editor;
    const use = titled(button('Use this one', () => this.use(id, flip.of(id)), 'primary'), 'This version stays in the code, as it is on the page now. You can still reject it then');
    use.disabled = !flip.of(id);
    const original = button('Keep the original', () => this.decide(() => api.keepOriginal(id), 'Could not keep the original.'));
    return [titled(original, 'The code is put back as it was before the note. The note is done and goes'), h('span', { class: 'grow' }), use];
  }

  private use(id: string, number: number): void {
    const { api } = this.editor;
    if (number) this.decide(() => api.useVersion(id, number), 'Could not keep it.');
  }

  private decide(ask: () => Promise<unknown>, failed: string): void {
    const { flip, session } = this.editor;
    void session.edits.ask(flip.settle(ask), failed);
  }

  /** Puts a version of a note on show, 0 the original, and marks it on the card. */
  show(id: string, number: number): void {
    const { flip, pageReach, popover, session, trials } = this.editor;
    if (flip.of(id) !== number) {
      pageReach.before(session.edits.get(id)!);
      flip.show(id, number);
    }
    if (number) {
      // The page is the person's to use while it shows a version: the editor's tools step back, and the card stays.
      this.editor.setMode('off');
      trials.showOn(id);
    }
    popover.update();
  }

  /** The note on the open card changed: its first version is put on show as soon as it is there, and one that had to wait for the agent. */
  follow(edit: Edit | undefined): void {
    const { flip } = this.editor;
    const next = flip.first(edit) ?? flip.after(edit);
    if (edit && next) this.show(edit.id, next);
  }

  /** The arrow keys flip through the versions, one for each press, and O shows the original while it is held. */
  key(edit: Edit | undefined, event: KeyboardEvent): boolean {
    const { flip, peek } = this.editor;
    const by = stepOf(event);
    if (!edit || (!by && !showsOriginal(event))) return false;
    if (!by) {
      if (!event.repeat) this.look(edit.id, event.key);
      return true;
    }
    // The key is taken all the same: the page would scroll sideways under the card.
    if (event.repeat || peek.held) return true;
    const next = flip.next(edit, by);
    if (next !== undefined) this.show(edit.id, next);
    this.makeWay(event.key);
    return true;
  }

  /** Shows the original for as long as `by`, the mouse or a key, is held: the code is put back, and the version put in again. `released` hears how long that was. */
  look(id: string, by: string, released: (ms: number) => void = () => undefined): void {
    const { flip, peek, popover } = this.editor;
    const from = flip.of(id);
    if (peek.held || from === 0) return;
    const since = performance.now();
    this.show(id, 0);
    const back = (): void => {
      // A card that closed meanwhile leaves the original in.
      if (!popover.card?.ids?.includes(id)) return;
      const ms = performance.now() - since;
      // A short click on its tab is not a look: the original stays.
      if ((by !== 'mouse' || ms >= LOOK_MS) && flip.of(id) === 0) this.show(id, from);
      released(ms);
      popover.update();
    };
    if (!this.makeWay(by, back)) whenReleased(by, back);
  }

  /** Where the card has to lie over what is compared, it steps back but for its tabs while `by` is held. Returns whether it does. */
  makeWay(by: string, back?: () => void): boolean {
    const { peek, popover } = this.editor;
    const element = popover.subject('items')?.getBoundingClientRect();
    const compared = element && popover.card?.compared?.(element);
    const tabs = popover.el.querySelector<HTMLElement>('.versions .tabs');
    if (!compared || !tabs || apart(popover.el.getBoundingClientRect(), compared)) return false;
    peek.hold(tabs, by, back);
    return true;
  }
}
