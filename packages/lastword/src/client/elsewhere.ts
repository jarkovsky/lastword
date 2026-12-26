import type { Editor } from './editor.js';
import type { Part } from './stage.js';
import { thisTab } from './storage.js';

/** How long a page has to show what was asked for: its text may come from data that is still loading. */
const WAIT_MS = 8000;
/** How often it is looked for meanwhile, when nothing else tells of a change. */
const LOOK_EVERY_MS = 500;

/** What the person asked to see that is on another page: the browser goes there, and it is shown once that page has it. */
export class Elsewhere implements Part {
  private readonly until = Date.now() + WAIT_MS;
  private asked = thisTab.take('asked');
  private timer = 0;

  constructor(private readonly editor: Editor) {
    if (!editor.open) this.asked = null;
  }

  goTo(page: string, id: string): void {
    thisTab.remember('asked', id);
    location.assign(page);
  }

  update(): void {
    if (!this.asked) return;
    const { decisions, elementCards, popover, session, wordings } = this.editor;
    const edit = session.edits.get(this.asked);
    const request = session.state.variations.find((one) => one.id === this.asked);
    const text = request && session.finder.textFor(request);
    // The card of versions writes the first of them into its text, which React has to have by then.
    // A page that led to another one is not waited for.
    const here = edit ? edit.page !== session.page || session.finder.anchors(edit).length > 0 : !!text && session.hydration.settledFor(text.parentElement);
    const left = this.until - Date.now();
    // What the person opens meanwhile comes first.
    const busy = !!popover.card || !!session.typing.active;
    window.clearTimeout(this.timer);
    if (!here && !busy && left > 0) {
      this.timer = window.setTimeout(() => this.editor.stage.render(), Math.min(left, LOOK_EVERY_MS));
      return;
    }
    const { asked } = this;
    this.asked = null;
    if (busy || (request && !(here && request.page === session.page))) return;
    if (decisions.waiting.some((one) => one.id === asked)) decisions.show(asked);
    else if (edit) elementCards.show(edit);
    else if (request) wordings.reveal(request);
  }
}
