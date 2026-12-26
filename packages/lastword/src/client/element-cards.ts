import type { Edit } from '../shared/protocol.js';
import { Answers } from './answers.js';
import { bringInSight } from './bounds.js';
import { type Child, button, glyph, h, solid } from './build.js';
import { blockFor, cloneOf } from './dom.js';
import type { Editor } from './editor.js';
import { Entry } from './entry.js';
import type { Wording } from './markers.js';
import type { Closing } from './popover.js';
import { comparing } from './status.js';

/** Opens the card with everything that was changed or noted on an element, from its marker or from the list of changes. */
export class ElementCards {
  readonly answers: Answers;
  /** Landed edits whose marker is back because the person asked to see them. */
  readonly revealed = new Set<string>();

  constructor(private readonly editor: Editor) {
    this.answers = new Answers(editor);
  }

  /** Opens the card of the marker that an edit is under. Returns whether there is one. */
  openMarked(id: string): boolean {
    const marker = this.editor.markers.of(id);
    if (marker) this.open(marker.ids, marker.element, () => marker.rect());
    return !!marker;
  }

  /** Opens the card of some edits on their element, or above the agent's card when that is not on the page. */
  open(ids: readonly string[], element: Element | null, rect: () => DOMRect | null): void {
    new ElementCard(this.editor, ids, element, rect).open();
  }

  /** Shows where a change is: on this page, or by going to the page it was made on. */
  reveal(edit: Edit): void {
    const { elsewhere, session } = this.editor;
    if (edit.page === session.page) this.show(edit);
    else elsewhere.goTo(edit.page, edit.id);
  }

  /** Opens the card of a change on this page: at its element, or above the agent's card when that is not here. */
  show(edit: Edit): void {
    const { agentCard, markers, stage } = this.editor;
    agentCard.leaveList();
    this.revealed.add(edit.id);
    markers.update();
    const element = markers.of(edit.id)?.element;
    if (element) bringInSight(element, agentCard.box);
    if (!this.openMarked(edit.id)) this.open([edit.id], null, () => agentCard.el.getBoundingClientRect());
    stage.render();
  }

  /** Starts on an edit that was not sent yet once more: its text is retyped, or its note reworded. */
  editAgain(edit: Edit): void {
    const { editor } = this;
    const anchor = editor.session.finder.anchors(edit)[0];
    if (!anchor) return;
    editor.popover.close();
    if (edit.kind === 'note') {
      const element = anchor instanceof Text ? anchor.parentElement : anchor;
      if (element) editor.writeNote(element, edit);
      return;
    }
    editor.setMode('edit');
    const block = anchor instanceof Text ? blockFor(anchor) : (cloneOf(anchor) ?? anchor);
    if (block) void editor.textTool.start({ block, node: anchor instanceof Text ? anchor : null });
  }

  /** Takes an edit back from the agent. An answer is in its box again, to send or to change. */
  takeBack(edit: Edit): void {
    if (edit.thread?.length && !edit.undo && edit.note) this.answers.box(edit.id).field.value = edit.note;
    this.editor.outbox.held.add(edit.id);
    void this.editor.session.edits.recall(edit.id);
  }
}

class ElementCard {
  /** What the card shows, as markup: it is drawn again only when that has changed, so that a button that is held stays. */
  private shown: string | null = null;
  /** Where the card was last held. */
  private last: DOMRect | null = null;

  constructor(
    private readonly editor: Editor,
    private readonly ids: readonly string[],
    private readonly element: Element | null,
    private readonly rect: () => DOMRect | null,
  ) {}

  private get edits(): Edit[] {
    return this.ids.flatMap((id) => this.editor.session.edits.get(id) ?? []);
  }

  /** The note on the card whose versions are being made or compared, if there is one. */
  private get round(): Edit | undefined {
    return this.edits.find(comparing);
  }

  open(): void {
    const { flip, peek, popover, session, trials, versionsCard } = this.editor;
    // A picture that did not come when the card was last open is asked for again.
    for (const id of this.ids) session.looks.askAgain(id);
    if (!this.edits.length) return;
    // The card this one takes the place of goes first, and what it showed with it.
    popover.close();
    const { round } = this;
    if (round?.versions?.live && trials.tries(round)) trials.showOn(round.id);
    popover.open(
      {
        kind: 'items',
        element: this.element,
        ids: this.ids,
        rect: () => this.placed(),
        stays: () => this.stays,
        update: () => {
          versionsCard.follow(this.round);
          this.draw();
        },
        key: (event) => versionsCard.key(this.round, event) || peek.key(event),
        compared: (box) => (this.round ? flip.room(this.round, box) : null),
        close: (why) => this.closed(why),
      },
      'popover',
    );
    this.draw();
  }

  /**
   * Where the card is held. A version that does not run can take the element off the page, and the framework can draw
   * it anew: the card of a note whose version is in the code stays where it was then, since it is the way back.
   */
  private placed(): DOMRect | null {
    const now = this.rect();
    if (now) return (this.last = now);
    const { round } = this;
    const { elementCards, markers } = this.editor;
    if (!round || !this.last || !this.stays) return null;
    const again = markers.of(round.id);
    // Drawn anew, the element has a marker again: the card moves over to it.
    if (again && again.element !== this.element && again.element.isConnected) queueMicrotask(() => elementCards.openMarked(round.id));
    return this.last;
  }

  /** Whether the card is the way back from a version in the code, or was a moment ago. */
  private get stays(): boolean {
    const { round } = this;
    const { flip } = this.editor;
    return !!round && (flip.of(round.id) > 0 || flip.justAsked);
  }

  private closed(why: Closing): void {
    const { elementCards, flip, peek, session, trials } = this.editor;
    elementCards.revealed.clear();
    session.overlay.tryOn(null);
    flip.clear();
    peek.showBefore(null);
    trials.closed(this.ids, why);
    elementCards.answers.tidy();
  }

  private draw(): void {
    const { elementCards, popover } = this.editor;
    const { edits } = this;
    if (!edits.length) return popover.close();
    const list = h('div', { class: 'items' }, ...edits.map((edit) => new Entry(this.editor, edit).draw()));
    const foot = solid(this.foot(edits));
    const card = solid([list, foot.length > 0 && h('div', { class: 'foot' }, ...foot)]) as HTMLElement[];
    const markup = card.map((part) => part.outerHTML).join('');
    if (markup === this.shown) return;
    const first = this.shown === null;
    this.shown = markup;

    const before = popover.el.querySelector('.items');
    const typing = popover.pin.root.activeElement;
    // A conversation is read from its end, and stays there while it grows.
    const toEnd = before ? atEnd(before) : first && edits.length === 1;
    const top = before?.scrollTop ?? 0;
    popover.el.replaceChildren(...card);
    for (const slot of list.querySelectorAll<HTMLElement>('[data-answer]')) {
      const box = elementCards.answers.box(slot.dataset.answer ?? '');
      box.field.placeholder = slot.dataset.asks ?? '';
      slot.replaceWith(box.el);
      // Measured once it is on the page.
      requestAnimationFrame(() => box.fit());
    }
    // Taken out and put back, a box loses the keyboard.
    if (typing instanceof HTMLTextAreaElement && typing.isConnected) typing.focus({ preventScroll: true });
    else if (typing instanceof HTMLButtonElement) sameButton(popover.el, typing)?.focus({ preventScroll: true });
    list.scrollTop = toEnd ? list.scrollHeight : top;
    stayAtEnd(list, toEnd);
  }

  private foot(edits: Edit[]): Child[] {
    const { editor, element } = this;
    const { markers, session, wordings } = editor;
    // A card of versions is kept short, to find room beside what is compared: its way to the code is in its head.
    const placed = edits.some(comparing) ? undefined : edits.find((edit) => session.sources.placeOf(edit));
    const waiting = (): Wording | null | undefined => element && markers.wordingOn(element);
    const compare = (): void => {
      const wording = waiting();
      if (wording) wordings.open(wording.node, wording.request);
    };
    return [
      !element && h('span', { class: 'grow', style: 'color:var(--muted);font-size:12px;align-self:center' }, 'Not on the page right now.'),
      waiting() && button('Versions of this text', compare, 'quiet', [glyph('layers')]),
      placed && button('Open in editor', () => editor.openCode(placed), 'quiet', [glyph('code')]),
    ];
  }
}

/** The button of a card that was drawn anew which stands for one it had: with the same words, on the same change. */
function sameButton(card: HTMLElement, was: HTMLButtonElement): HTMLButtonElement | undefined {
  const about = (button: Element): string | undefined => button.closest<HTMLElement>('.item')?.dataset.id;
  return [...card.querySelectorAll('button')].find((button) => button.textContent === was.textContent && about(button) === about(was));
}

/** Whether a list is scrolled to its end, were it `height` tall. */
const atEnd = (list: Element, height = list.scrollHeight): boolean => height - list.scrollTop - list.clientHeight < 8;

/**
 * Keeps a list that is read at its end there as what it holds grows, or as it gets less room itself: the pictures of a clip
 * come a moment after it is drawn, and a card is fitted into the window once it is placed. Any other list keeps what has
 * the keyboard in view.
 */
function stayAtEnd(list: HTMLElement, stays: boolean): void {
  // A scroll is told of a frame late. What the list holds may have grown in that frame, which would make the end look left.
  let height = list.scrollHeight;
  list.addEventListener('scroll', () => (stays = atEnd(list, height)), { passive: true });
  const growth = new ResizeObserver(() => {
    if (stays && list.isConnected) list.scrollTop = list.scrollHeight;
    else showFocused(list);
    height = list.scrollHeight;
  });
  for (const item of [list, ...list.children]) growth.observe(item);
}

/** Scrolls a list down to the button in it that has the keyboard. */
export function showFocused(list: Element): void {
  const { activeElement: focused } = list.getRootNode() as ShadowRoot;
  if (focused instanceof HTMLButtonElement && list.contains(focused)) list.scrollTop += Math.max(0, focused.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom + 8);
}
