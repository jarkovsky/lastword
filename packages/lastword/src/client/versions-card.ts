import type { Edit, Versions } from '../shared/protocol.js';
import { tryWhy } from '../shared/why.js';
import { type Child, button, glyph, h, titled } from './build.js';
import { showsOriginal, stepOf } from './choices.js';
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
    if (edit.status === 'sent' || edit.status === 'working') {
      return [grow, titled(button('Stop', () => void session.edits.ask(api.recall(id), 'Could not stop it.'), '', [glyph('stop')]), 'No more are built. What was pictured is kept, and the code is put back')];
    }
    if (edit.status === 'landed') return this.choice(edit);
    if (!versions.dirty) return [discard, grow, button('Send again', () => void session.retry(id), 'primary')];
    // The version the hub could not take out may still be kept: it is what the code holds.
    const { live } = versions;
    return [
      !!live && titled(button('Use this one', () => this.use(id, live)), `Keep version ${live} in the code as it is now`),
      grow,
      button('Put the code back', () => void session.retry(id), 'primary', [glyph('undo')]),
    ];
  }

  /** Once the versions are ready: use the one on show, try it first, or keep the original. */
  private choice({ id, versions }: Edit & { versions: Versions }): Child[] {
    const { api, flip, session, trials } = this.editor;
    const on = flip.of(id);
    const version = versions.list[on - 1];
    const use = titled(
      button('Use this one', () => this.use(id, flip.of(id)), 'primary'),
      version?.kept ? 'Keep this version in the code, as it is. You can still reject it then' : 'The agent builds this version again, for good. You can still reject it then',
    );
    use.disabled = !on;
    const original = button('Keep the original', () => {
      flip.clear();
      void session.edits.ask(api.keepOriginal(id), 'Could not keep the original.');
    });
    const start = (): void => {
      const now = flip.of(id);
      if (now) void trials.start(id, now);
    };
    const canTry = version?.kept && version.seen === 'shown' && versions.live !== on;
    return [
      titled(original, 'The code stays as it was before the note. The note is done and goes'),
      h('span', { class: 'grow' }),
      canTry && titled(button('Try it', start, '', [glyph('play')]), 'Put this version in the code for now, to use it on the page'),
      use,
    ];
  }

  private use(id: string, number: number): void {
    const { api, flip, session } = this.editor;
    flip.clear();
    if (number) void session.edits.ask(api.useVersion(id, number), 'Could not send.');
  }

  /** Puts a version of a note on show over its element, 0 the original, and marks it on the card. */
  show(id: string, number: number): void {
    const { flip, popover, session, trials } = this.editor;
    const edit = session.edits.get(id);
    if (edit) {
      // Looking at another takes the one that is tried out of the code. So goes the line that says why one could not be tried.
      const leavesTried = trials.tries(edit) && edit.versions?.live !== number;
      if (leavesTried || (flip.of(id) !== number && tryWhy(edit))) void trials.stop(id);
      session.looks.askAgain(id, number);
      flip.show(edit, number);
    }
    popover.update();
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
    // The key is taken all the same: the page would scroll sideways under the picture.
    if (event.repeat || peek.held) return true;
    const next = flip.next(edit, by);
    if (next !== undefined) this.show(edit.id, next);
    this.makeWay(event.key);
    return true;
  }

  /** Shows the original for as long as `by`, the mouse or a key, is held. `released` hears how long that was. */
  look(id: string, by: string, released: (ms: number) => void = () => undefined): void {
    const { flip, peek, popover } = this.editor;
    if (peek.held || flip.seen(id) === 0) return;
    const since = performance.now();
    flip.look(true);
    popover.update();
    const back = (): void => {
      // A card that closed meanwhile has taken what it showed with it.
      if (!popover.card?.ids?.includes(id)) return;
      flip.look(false);
      released(performance.now() - since);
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
