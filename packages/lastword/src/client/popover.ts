import { type Child, h, solid } from './build.js';
import type { Editor } from './editor.js';
import { arriveFrom } from './spots.js';
import type { Part } from './stage.js';

/** Why a card closes: the person goes on to something else, turned it away with Escape, or its element was replaced. */
export type Closing = 'left' | 'dismissed' | 'replaced';

/** A card over the page: what it is about, and what it does while it is open. */
export interface Card {
  kind: 'items' | 'note' | 'wordings';
  /** The element it is attached to. Null puts it above the agent's card. */
  element: Element | null;
  /** The edits the card of an element is about. */
  ids?: readonly string[];
  /** For other wordings: the request whose answers it shows. */
  request?: () => string | null;
  /** Where on screen what it is about is. Null closes it. */
  rect: () => DOMRect | null;
  /** Whether what it is about fills its line, so that the card can go beside it. */
  wide?: boolean;
  /** What the card is held to, when that is not the element: one that stays put while the element changes its size. */
  anchor?: () => Element | null;
  /** The room that versions being compared take around their element's box, which the card keeps clear of. */
  compared?: (element: DOMRect) => DOMRect | null;
  /** Whether the card stays open when its element leaves the page. */
  stays?: () => boolean;
  /** Called when something changed while it is open. */
  update?: () => void;
  close?: (why: Closing) => void;
  /** Keys pressed while the caret is nowhere in the editor. Returns whether the key was used. */
  key?: (event: KeyboardEvent) => boolean;
}

/** The one card that can be open over the page. */
export class Popover implements Part {
  readonly el = h('div', { class: 'surface popover' });
  readonly pin;
  card: Card | null = null;

  constructor(private readonly editor: Editor) {
    // Over the agent's card, where the two meet.
    this.pin = editor.stage.pins.create(201, { stays: true });
    this.pin.root.append(this.el);
    // It grows with what comes in late, such as the pictures of a clip.
    new ResizeObserver(() => editor.stage.wake()).observe(this.el);
  }

  open(card: Card, look: string, ...content: Child[]): void {
    this.close();
    this.card = card;
    this.el.className = `surface ${look}`;
    this.el.replaceChildren(...solid(content));
    // A picture of a clip that did not come when it was last shown is asked for again.
    this.editor.clips.pictures.again();
    this.editor.stage.wake();
  }

  close(why: Closing = 'left'): void {
    const { card } = this;
    if (!card) return;
    this.card = null;
    // A button of the card that is held is let go. Whoever closes the card draws what comes next.
    this.editor.stage.hold?.end(false);
    this.el.replaceChildren();
    this.pin.show(false);
    card.close?.(why);
  }

  /** The element that the open card is about, when it is a card of this kind. */
  subject(kind: Card['kind']): HTMLElement | null {
    return this.card?.kind === kind && this.card.element instanceof HTMLElement ? this.card.element : null;
  }

  /** Whether the card with everything changed on an element is open. */
  shows(element: Element): boolean {
    return this.card?.kind === 'items' && this.card.element === element;
  }

  update(): void {
    this.card?.update?.();
  }

  place(): void {
    const { card } = this;
    if (!card) return;
    const rect = card.rect();
    if (!rect) return this.close(card.element && !card.element.isConnected ? 'replaced' : 'left');
    const { spots, stage } = this.editor;
    this.pin.show(true);
    const element = card.element?.isConnected ? card.element : null;
    // The card of a marker keeps clear of the whole element, not only of the words that are marked.
    const own = card.kind === 'items' ? element?.getBoundingClientRect() : undefined;
    const left = own ? Math.min(own.left, rect.left) : rect.left;
    const around = own ? new DOMRect(left, rect.top, Math.max(own.right, rect.right) - left, rect.height) : rect;
    const box = this.pin.el.getBoundingClientRect();
    const at = spots.beside('pop', card, rect, box, !!card.wide, around, (own && card.compared?.(own)) ?? undefined);
    stage.pins.place(this.pin, card.anchor?.() ?? element, Math.round(at.left), Math.round(at.top));
    arriveFrom(this.el, at, rect, box);
  }
}
