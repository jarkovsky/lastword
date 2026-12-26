import type { Edit } from '../shared/protocol.js';
import type { Editor } from './editor.js';
import type { Closing } from './popover.js';
import type { Part } from './stage.js';
import { thisTab } from './storage.js';

/** How long the hub has to answer before a version is asked out of the code again. */
const STOP_AGAIN_MS = 2000;

/** A version of a note that this tab put in the code, where the page can be used: on which card, and when it comes out. */
export class Trials implements Part {
  /** The note whose card is open on the version being tried, for a page loaded again in this tab. */
  private card = thisTab.recall('trial-card');
  /** The notes whose card was opened on this page for their trial. It opens by itself once. */
  private readonly opened = new Set<string>();
  /** When each version was last asked out of the code. */
  private readonly stopped = new Map<string, number>();

  constructor(private readonly editor: Editor) {}

  /** Whether this tab tries a version of a note now. */
  tries(edit: Edit): boolean {
    return !!edit.versions?.live && !edit.versions.chosen && (edit.status === 'landed' || edit.status === 'working') && edit.versions.liveIn === this.editor.tab;
  }

  /** Whether the open card is that of a note whose version is being tried: the page is there to be used meanwhile. */
  get onCard(): boolean {
    const { popover, session } = this.editor;
    return (popover.card?.ids ?? []).some((id) => {
      const edit = session.edits.get(id);
      return !!edit && this.tries(edit);
    });
  }

  async stop(id: string): Promise<void> {
    // Asked once: the page draws again many times before the hub's answer comes.
    const now = Date.now();
    if (now - (this.stopped.get(id) ?? 0) < STOP_AGAIN_MS) return;
    this.stopped.set(id, now);
    const { api, flip, session, tab } = this.editor;
    await session.edits.ask(flip.settle(() => api.showVersion(id, 0, tab, session.page)), 'Could not take it out of the code.');
  }

  /** The card of a note is open on the version being tried. */
  showOn(id: string): void {
    this.opened.add(id);
    this.keepCard(id);
  }

  /** The card of these notes closed. The version stays in the code, and its card comes back by itself only when the person did not close it. */
  closed(ids: readonly string[], why: Closing): void {
    for (const id of ids) {
      const edit = this.editor.session.edits.get(id);
      if (!edit || !this.tries(edit)) continue;
      if (why === 'replaced' || this.editor.clips.recorder.on) this.opened.delete(id);
      else if (this.card === id) this.keepCard(null);
    }
  }

  private keepCard(id: string | null): void {
    this.card = id;
    thisTab.remember('trial-card', id);
  }

  update(): void {
    const { clips, elementCards, open, popover, session } = this.editor;
    const tried = session.state.edits.filter((edit) => this.tries(edit));
    // Put away for a recording, the editor is not hidden: the version stays in the code, to be recorded.
    const hidden = !open && !clips.recorder.on;
    for (const edit of tried) if (hidden || edit.page !== session.page) void this.stop(edit.id);
    const edit = tried.find((one) => one.id === this.card);
    if (open && edit && !popover.card && !this.opened.has(edit.id)) elementCards.openMarked(edit.id);
  }
}
