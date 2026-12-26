import { type Edit, type VariationRequest, inRound } from '../shared/protocol.js';
import { cloneOf } from './dom.js';
import type { Editor } from './editor.js';
import { showFocused } from './element-cards.js';
import { takesTyping } from './mode-keys.js';
import type { Part } from './stage.js';
import { changesOf, shorten, waits } from './status.js';
import { thisTab } from './storage.js';

/** Something that waits for the person: what an agent made of a note, or versions of a text to pick from. */
export interface Waiting {
  id: string;
  page: string;
  edit?: Edit;
  request?: VariationRequest;
}

/** Something the person has decided, and how. */
export interface Decided {
  id: string;
  text: string;
  how: string;
}

/** Whether words are typed into an element, and not a box ticked or a choice made. */
const takesWords = (target: EventTarget | null): target is HTMLElement => takesTyping(target) && !target.matches('select, [type=checkbox], [type=radio], [type=range]');

/** A click this soon after a card came in its place was meant for the card before it. */
const DOUBLE_CLICK_MS = 500;

/**
 * What waits for a decision, as a list to go through: deciding on one opens the next, on this page first and then on the
 * others. What was decided and what was put off is kept for the tab, because the way leads from page to page.
 */
export class Decisions implements Part {
  /** All that waits, in the order it is gone through. */
  waiting: Waiting[] = [];
  /** What was decided since the list was last looked at with nothing left on it. */
  decided: Decided[];
  /** The one that was opened from here. The keyboard is on its card. */
  at: string | null = null;
  /** Those that were put off, which come last. */
  private later: string[];
  /** What waits, or waited, on the card that is open, as it stood then. */
  private judged = new Map<string, Edit>();
  /** Whether the list was looked at. */
  private looked = false;
  private openedAt = 0;
  /** The fields of the page that something was typed into. */
  private readonly typedInto = new Set<HTMLElement>();

  constructor(private readonly editor: Editor) {
    const { decided = [], later = [] } = JSON.parse(thisTab.recall('decisions') ?? '{}') as { decided?: Decided[]; later?: string[] };
    this.decided = decided;
    this.later = later;
    window.addEventListener('input', ({ target }) => takesWords(target) && target !== editor.host.el && !cloneOf(target) && this.typedInto.add(target), { capture: true });
    const twice = (event: MouseEvent): void => {
      if (event.detail > 1 && performance.now() - this.openedAt < DOUBLE_CLICK_MS) event.stopPropagation();
    };
    editor.popover.el.addEventListener('click', twice, { capture: true });
  }

  update(): void {
    const { agentCard, popover, session } = this.editor;
    const order = this.waiting;
    this.waiting = this.inOrder();
    if (!popover.card) this.at = null;

    // Whatever was pressed, a note is decided on when it goes from its open card, is turned down there, or has its version.
    const before = this.judged;
    this.judged = new Map();
    let done: Decided | null = null;
    for (const id of popover.card?.ids ?? []) {
      const was = before.get(id);
      const now = session.edits.get(id);
      const chosen = was && inRound(was) ? now?.versions?.chosen : undefined;
      if (was && (!now || chosen || (now.undo && !was.undo))) {
        const how = chosen ? `Version ${chosen} used` : now ? 'Rejected' : inRound(was) ? 'Original kept' : 'Resolved';
        done = { id, text: shorten(was.note ?? ''), how };
      }
      else if (now && (was || waits(now))) this.judged.set(id, waits(now) ? now : was!);
    }

    const waiting = new Set(this.waiting.map((one) => one.id));
    this.keep(
      this.decided.filter((one) => !waiting.has(one.id)),
      this.later.filter((id) => waiting.has(id)),
    );
    if (agentCard.panel === 'changes') this.looked = true;
    else if (this.looked) {
      this.looked = false;
      if (!waiting.size) this.keep([], []);
    }
    // One that was decided on in another tab is not gone on from here.
    if (done && document.hasFocus()) this.goOn(done, order);
  }

  /** How many wait besides this one. */
  others(id: string): number {
    return this.waiting.filter((one) => one.id !== id).length;
  }

  /** The versions of a text are picked from, or turned away. Only whoever came from the list goes on in it. */
  picked(request: VariationRequest, how: string): void {
    if (this.at !== request.id) return;
    const order = this.waiting;
    this.waiting = this.waiting.filter((one) => one.id !== request.id);
    this.goOn({ id: request.id, text: `“${shorten(request.text, 44)}”`, how }, order);
  }

  /** Goes on without a decision. What still waits comes back at the end. */
  skip(id: string): void {
    const order = this.waiting;
    if (order.some((one) => one.id === id)) this.keep(this.decided, [...this.later.filter((other) => other !== id), id]);
    const next = this.after(id, order);
    if (next) this.open(next);
  }

  /** Opens one of them, on the page it is on. */
  open({ id, page }: Waiting): void {
    const { agentCard, elementCards, elsewhere, session, stage, toast } = this.editor;
    if (page === session.page) return this.show(id);
    // The answer begun to a note that is gone goes with it.
    elementCards.answers.tidy();
    if (this.editor.unsaved || this.typing) {
      toast.show(`The next one is on ${page}. What you typed here would be lost: send it or clear it first.`);
      agentCard.show('changes');
      stage.render();
      return;
    }
    // Leaving the page would cut off what is on its way to the hub.
    void session.edits.settled().then(() => elsewhere.goTo(page, id));
  }

  /** Opens one on this page, and puts the keyboard on its card. */
  show(id: string): void {
    const { elementCards, popover, session, stage, wordings } = this.editor;
    const edit = session.edits.get(id);
    const request = session.state.variations.find((one) => one.id === id);
    this.at = id;
    this.openedAt = performance.now();
    if (edit && !popover.card?.ids?.includes(id)) elementCards.show(edit);
    else if (!edit && request) wordings.reveal(request);
    // The card that made way for this one took it back.
    this.at = id;
    stage.render();
    // On the page, so that it can take the keyboard.
    stage.place();
    const part = popover.el.querySelector(`[data-id="${id}"]`) ?? popover.el;
    const stop = part.querySelector<HTMLElement>('.btn.primary:not([disabled])') ?? part.querySelector<HTMLElement>('.tab.on');
    stop?.focus({ preventScroll: true });
    // Of several notes on one card, this one is brought into view.
    const list = stop?.closest('.items');
    if (list) showFocused(list);
  }

  private goOn(done: Decided, order: Waiting[]): void {
    const { popover, session, toast } = this.editor;
    this.keep([...this.decided.filter((one) => one.id !== done.id), done], this.later);
    const next = this.after(done.id, order);
    if (!next) {
      // Nothing is left to do on the card of a note whose version was chosen. One that was turned down shows its code going back.
      if (session.edits.get(done.id)?.versions?.chosen && !session.edits.get(done.id)?.undo) popover.close();
      return toast.show('All decided');
    }
    // Whoever is typing in the page by now is left alone.
    if (!session.typing.active) this.open(next);
  }

  /** What comes after one of them: on this page, down from it and then from the top, then on the others, then what was put off. */
  private after(id: string, order: Waiting[]): Waiting | undefined {
    const at = order.findIndex((one) => one.id === id);
    const left = new Map(this.waiting.map((one) => [one.id, one]));
    left.delete(id);
    const round = [...order.slice(at + 1), ...order.slice(0, Math.max(at, 0)), ...this.waiting].flatMap((one) => left.get(one.id) ?? []);
    const rank = ({ id: one, page }: Waiting): number => (this.later.includes(one) ? 2 : page === this.editor.session.page ? 0 : 1);
    return round.sort((one, other) => rank(one) - rank(other))[0];
  }

  private inOrder(): Waiting[] {
    const { session } = this.editor;
    const { finder, page } = session;
    const all: Waiting[] = [
      ...changesOf(session.state).filter(waits).map((edit) => ({ id: edit.id, page: edit.page, edit })),
      ...session.state.variations.filter((request) => request.status === 'done' && request.options.length).map((request) => ({ id: request.id, page: request.page, request })),
    ];
    if (all.length < 2) return all;
    const pages = [page, ...new Set(all.map((one) => one.page))];
    const places = new Map(all.map((one) => [one.id, one.page !== page ? undefined : one.edit ? finder.anchors(one.edit)[0] : one.request && finder.textFor(one.request)]));
    // As the page is read, wherever it is scrolled to. What is not on it comes after what is.
    const down = (one?: Node | null, other?: Node | null): number => {
      if (!one || !other) return Number(!one) - Number(!other);
      return one === other ? 0 : one.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
    };
    return all.sort(
      (one, other) =>
        this.later.indexOf(one.id) - this.later.indexOf(other.id) || pages.indexOf(one.page) - pages.indexOf(other.page) || down(places.get(one.id), places.get(other.id)),
    );
  }

  /** Whether a field of the page holds something the person typed, which another page, or this one loaded again, would lose. */
  get typing(): boolean {
    return [...this.typedInto].some((field) => field.isConnected && !!((field as HTMLInputElement).value ?? field.textContent)?.trim());
  }

  private keep(decided: Decided[], later: string[]): void {
    const now = JSON.stringify({ decided, later });
    if (now === JSON.stringify({ decided: this.decided, later: this.later })) return;
    this.decided = decided;
    this.later = later;
    thisTab.remember('decisions', decided.length || later.length ? now : null);
  }
}
