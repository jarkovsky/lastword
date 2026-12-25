import { type Child, grow, h, onEnter, sendButton } from './build.js';
import { ClipSlot } from './clip-slot.js';
import type { Editor } from './editor.js';

/** The box to write to the agent in, about the page as a whole. */
export class Composer {
  readonly el: HTMLElement;
  private readonly clip: ClipSlot;
  private readonly field = h('textarea', { placeholder: 'Ask for a change on this page…', rows: 2, 'aria-label': 'Message for the agent' });
  private readonly plane = sendButton(() => this.send());

  /** `controls` are the ones under the field. */
  constructor(
    private readonly editor: Editor,
    controls: Child,
  ) {
    this.clip = new ClipSlot(editor.clips, () => this.focus());
    this.el = h('div', { class: 'composer' }, this.clip.el, this.field, h('div', { class: 'under' }, controls, this.clip.control(true), this.plane));
    this.field.addEventListener('input', () => this.fit());
    onEnter(this.field, () => this.send());
  }

  /** Whether words or a clip wait in it. */
  get begun(): boolean {
    return !!this.field.value.trim() || this.clip.holds;
  }

  focus(): void {
    this.field.focus({ preventScroll: true });
  }

  private send(): void {
    const { agentCard, session, stage } = this.editor;
    const text = this.field.value.trim();
    if (this.clip.waitsForWords(text) || !text) return;
    this.field.value = '';
    this.fit();
    // The answer is worth watching come in.
    agentCard.show('agent');
    const id = session.setNote(null, text, { clip: this.clip.change() });
    this.clip.clear();
    void session.send([id]).then(() => stage.render());
    stage.render();
  }

  /** The field grows with what is written. While something is, its button is the filled one, not the one that sends the changes. */
  private fit(): void {
    grow(this.field, 52, 170);
    const written = !!this.field.value.trim();
    this.plane.classList.toggle('ready', written);
    this.editor.agentCard.el.classList.toggle('writing', written);
  }
}
