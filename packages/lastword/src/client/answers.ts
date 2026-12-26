import { grow, h, onEnter, sendButton } from './build.js';
import { ClipSlot } from './clip-slot.js';
import type { Editor } from './editor.js';
import { answered } from './status.js';

/** The boxes notes are answered in. What the person has begun in one outlasts the card it is on, for as long as its note is there. */
export class Answers {
  private readonly boxes = new Map<string, AnswerBox>();

  constructor(private readonly editor: Editor) {}

  box(id: string): AnswerBox {
    const box = this.boxes.get(id) ?? new AnswerBox(this.editor, id);
    this.boxes.set(id, box);
    return box;
  }

  get unsaved(): boolean {
    return [...this.boxes.values()].some((box) => box.begun);
  }

  /** Lets go of the boxes of notes that are gone. */
  tidy(): void {
    for (const [id, box] of this.boxes) {
      if (this.editor.session.edits.get(id)) continue;
      box.clip.clear();
      this.boxes.delete(id);
    }
  }
}

class AnswerBox {
  readonly el: HTMLElement;
  readonly field = h('textarea', { rows: 1, 'aria-label': 'Answer to the agent' });
  readonly clip: ClipSlot;
  private readonly plane = sendButton(() => this.send());

  constructor(
    private readonly editor: Editor,
    private readonly id: string,
  ) {
    this.clip = new ClipSlot(editor.clips, () => this.comeBack(), undefined, () => this.element());
    this.field.addEventListener('input', () => this.fit());
    onEnter(this.field, () => this.send());
    this.el = h('div', { class: 'answering' }, this.clip.el, h('div', { class: 'answer' }, this.field, this.clip.control(), this.plane));
    keepInView(this.el);
  }

  /** Whether words or a clip wait in it. */
  get begun(): boolean {
    return !!this.field.value || this.clip.holds;
  }

  /** Takes the height of what is written in it. */
  fit(): void {
    grow(this.field, 30, 110);
    this.plane.classList.toggle('ready', !!this.field.value.trim());
  }

  private send(): void {
    const { session, stage } = this.editor;
    const text = this.field.value.trim();
    const edit = session.edits.get(this.id);
    if (!edit || !answered(edit) || this.clip.waitsForWords(text) || !text) return;
    this.field.value = '';
    this.fit();
    void session.follow(this.id, text, this.clip.change() ?? undefined);
    this.clip.clear();
    stage.render();
  }

  /** After a recording for the answer, the card of its note opens again. */
  private comeBack(): void {
    const { elementCards, session, toast } = this.editor;
    const edit = session.edits.get(this.id);
    // Going to another page would load it, and what was recorded is kept in this one only.
    if (edit?.page === session.page) elementCards.reveal(edit);
    else if (edit) toast.show(`What you recorded waits in the answer to the note on ${edit.page}.`);
  }

  /** The element the note is about, whose movement goes with the clip. */
  private element(): Element | null {
    const { session } = this.editor;
    const edit = session.edits.get(this.id);
    const anchor = edit && session.finder.anchors(edit)[0];
    return anchor instanceof Element ? anchor : null;
  }
}

/** Scrolls the list a box is in whenever the box grows, so that it and the buttons under it stay in view. */
function keepInView(box: HTMLElement): void {
  let tall = 0;
  new ResizeObserver(() => {
    const height = box.offsetHeight;
    // The height it has when it comes on the page scrolls nothing.
    const grew = tall > 0 && height > tall;
    tall = height;
    const list = box.closest<HTMLElement>('.items');
    const item = box.closest<HTMLElement>('.item');
    if (!grew || !list || !item) return;
    const end = list.getBoundingClientRect().top + list.clientTop + list.clientHeight - parseFloat(getComputedStyle(list).paddingBottom);
    const below = item.getBoundingClientRect().bottom - end;
    if (below > 0) list.scrollTop += Math.ceil(below);
  }).observe(box);
}
