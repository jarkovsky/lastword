import type { Edit } from '../shared/protocol.js';
import { MOD, button, glyph, grow, h, onEnter } from './build.js';
import { ClipSlot } from './clip-slot.js';
import { fillsLine, rectOf } from './dom.js';
import type { Editor } from './editor.js';
import { shorten } from './status.js';
import { ANY_VERSIONS, askVersions } from './versions.js';

/** The box a note to the agent is written in, pinned to an element. */
export class NoteBox {
  private readonly input = h('textarea', { placeholder: 'What should change here?', rows: 2, 'aria-label': 'Note for the agent' });
  private readonly versions;
  private readonly clip: ClipSlot;
  private readonly ways: HTMLButtonElement[];
  private readonly card: HTMLElement;

  /**
   * @param existing The note that is reworded, if it is not a new one.
   * @param quote The words the person had selected.
   */
  constructor(
    private readonly editor: Editor,
    private readonly block: HTMLElement,
    private readonly existing?: Edit,
    private readonly quote?: string,
  ) {
    this.input.value = existing?.note ?? '';
    this.versions = askVersions(existing?.versions?.count, () => this.ready());
    // After a recording, the same box opens again, with what was written and what was recorded.
    this.clip = new ClipSlot(editor.clips, () => this.open(), existing?.clip, () => (block.isConnected ? block : null));
    // With Live on, a note that is written is sent: there is one way on.
    this.ways = editor.outbox.live
      ? [choice('primary', () => this.save(true), glyph('send'), 'Send', h('kbd', null, '↵'))]
      : [
          choice('quiet', () => this.save(true), 'Send now', h('kbd', null, `${MOD}↵`)),
          choice('primary', () => this.save(false), existing ? 'Save' : 'Add note', h('kbd', null, '↵')),
        ];
    this.input.addEventListener('input', () => {
      this.fit();
      this.ready();
    });
    onEnter(this.input, (event) => this.save(editor.outbox.live || event.metaKey || event.ctrlKey));
    const said = existing?.quote ?? quote;
    this.card = h(
      'div',
      { class: 'card' },
      said ? h('div', { class: 'quote' }, `“${shorten(said, 160)}”`) : null,
      this.input,
      this.versions.element,
      this.clip.el,
      h('div', { class: 'under' }, button('Cancel', () => this.cancel(), 'quiet'), this.clip.control(), h('span', { class: 'grow' }), ...this.ways),
    );
  }

  open(): void {
    const { agentCard, clips, popover, stage } = this.editor;
    popover.open(
      {
        kind: 'note',
        element: this.block,
        // Its element can go while the note is written. The box then waits over the agent's card.
        rect: () => (this.block.isConnected ? rectOf(this.block) : agentCard.el.getBoundingClientRect()),
        wide: fillsLine(this.block),
        close: (why) => {
          // Put aside to record a clip for it, it comes back as it is.
          if (clips.recorder.on) return;
          if (why !== 'dismissed' && this.words) this.keep(this.words);
          this.clip.clear();
        },
      },
      'sheet note',
      this.card,
    );
    this.ready();
    // On the page first: words that are in it already have no height before that.
    stage.place();
    this.fit();
    stage.place();
    this.input.focus({ preventScroll: true });
  }

  private get words(): string {
    return this.input.value.trim();
  }

  private fit(): void {
    grow(this.input, 60, 180);
  }

  /** There is nothing to send until something is asked for: in words, or as versions to compare. */
  private ready(): void {
    const versions = !!this.versions.count();
    this.input.placeholder = versions ? 'What should they try? Leave it empty to let the agent decide' : 'What should change here?';
    for (const way of this.ways) way.disabled = !this.words && !versions && !this.clip.holds;
  }

  private cancel(): void {
    this.editor.popover.close('dismissed');
    this.editor.stage.render();
  }

  private save(send: boolean): void {
    const { outbox, popover, stage } = this.editor;
    // Asked for versions and told nothing more, the agent decides what they are to vary.
    const note = this.words || (this.versions.count() ? ANY_VERSIONS : '');
    if (this.clip.waitsForWords(note)) return;
    if (!note) return this.input.focus({ preventScroll: true });
    const id = this.keep(note);
    popover.close('dismissed');
    if (id && send) void outbox.send([id]);
    stage.render();
  }

  /** Keeps the note with the changes that wait. Returns its id, or null when it asks for just what it did before. */
  private keep(note: string): string | null {
    const { existing, quote } = this;
    const versions = this.versions.count();
    const clip = this.clip.change();
    if (existing && note === existing.note && clip === undefined && versions === existing.versions?.count) return null;
    this.editor.textTool.picked = null;
    return this.editor.session.setNote(this.block, note, { id: existing?.id, quote, versions, clip });
  }
}

const choice = (look: string, press: () => void, ...content: (Node | string)[]): HTMLButtonElement => h('button', { class: `btn ${look}`, type: 'button', onclick: press }, ...content);
