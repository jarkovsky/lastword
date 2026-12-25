import { ALT, type Child, glyph, h, keepCaret, line, solid } from './build.js';
import { askLine } from './choices.js';
import { blockFor, cloneOf, fillsLine, inUi, placeCaret, textAt, textNodesIn } from './dom.js';
import { Drawn } from './drawn.js';
import type { Editor } from './editor.js';
import { Outline } from './outline.js';
import type { Pin } from './pins.js';
import type { ActiveEdit } from './typing.js';
import { arriveFrom } from './spots.js';
import type { Part } from './stage.js';
import { type Target, isText } from './target.js';
import { wordingsToAsk } from './wordings.js';

/** Retyping a text in its place: starting on it, going on to the next, and the card beside it. */
export class TextTool implements Part {
  /** A text that cannot be retyped, picked to leave a note on or to look up. */
  picked: HTMLElement | null = null;
  /** Where what is worked on is, for what keeps clear of it. */
  subject: DOMRect | null = null;
  readonly sheetPin: Pin;
  private readonly sheet = h('div', { class: 'surface sheet edit' });
  private readonly outline: Outline;
  private readonly drawn = new Drawn();
  /** The page's own text node the person is working on. */
  private node: Text | null = null;
  /** Counts the clicks that start on a text, so that one that waited is dropped when something else came meanwhile. */
  private turn = 0;

  constructor(private readonly editor: Editor) {
    const { pins } = editor.stage;
    this.outline = new Outline(pins, 2, 'active');
    // Over the agent's card, where the two meet.
    this.sheetPin = pins.create(200);
    this.sheetPin.root.append(this.sheet);
  }

  /** The copy that is being typed into, when an event happens in it. */
  typedIn(event: Event): HTMLElement | null {
    const copy = this.editor.session.typing.active?.clone;
    return copy?.contains(event.target as Node) ? copy : null;
  }

  /** Lets go of what was picked, and of a click that still waits for the hub. */
  drop(): void {
    this.turn++;
    this.picked = this.node = null;
  }

  /** Starts retyping a text, or picks it when it is data. `at` is where it was clicked. */
  async start(target: Target, at?: { x: number; y: number }): Promise<void> {
    const { pointing, session, stage, toast } = this.editor;
    const { block, node } = target;
    const turn = ++this.turn;
    if (!isText(target)) return stage.render();
    if (session.typing.isBusy(block)) {
      toast.show('The agent is working on this. You can change it again once it has landed.');
      return stage.render();
    }
    const data = !!node && (await session.sources.isAllData(block));
    if (turn !== this.turn || !block.isConnected) return;
    this.node = node;
    if (data) {
      this.picked = block;
      return stage.render();
    }
    const { clone } = session.typing.begin(block);
    clone.focus({ preventScroll: true });
    const hit = at && textAt(at.x, at.y);
    if (hit && clone.contains(hit.node)) document.getSelection()?.collapse(hit.node, hit.offset);
    else placeCaret(clone, (clone.textContent ?? '').length);
    pointing.leave();
    stage.render();
  }

  /** Goes on to the next or the previous text, in the order of the page. */
  step(by: 1 | -1): void {
    const { session } = this.editor;
    const current = session.typing.active?.block;
    session.typing.commit();
    const seen = textNodesIn(document.body).filter((node) => !inUi(node) && !cloneOf(node) && node.parentElement?.getClientRects().length);
    const blocks = [...new Set(seen.flatMap((node) => blockFor(node) ?? []))];
    const index = current ? blocks.indexOf(current) : -1;
    const next = blocks[(index + by + blocks.length) % blocks.length];
    if (!next) return;
    next.scrollIntoView({ block: 'nearest' });
    void this.start({ block: next, node: textNodesIn(next)[0] ?? null });
  }

  update(): void {
    const { editor, picked } = this;
    if (picked && !picked.isConnected) this.picked = null;
    if (this.node && !this.node.isConnected) this.node = null;
    const { active } = editor.session.typing;
    if (active) this.drawRetyping(active);
    else if (this.picked && editor.on) this.drawPicked(this.picked);
    else if (this.drawn.changed('sheet', 'none')) this.sheet.replaceChildren();
  }

  /** The card beside a text that is retyped. Its buttons leave the caret in the text. */
  private drawRetyping({ block, clone, editId }: ActiveEdit): void {
    const { editor, node } = this;
    const { outbox, session, stage, wordings } = editor;
    const shared = node ? session.finder.shared(node) : 0;
    if (!this.drawn.changed('sheet', clone, node, editId, shared, wordings.count, outbox.live)) return;
    const note = (): void => {
      const selection = document.getSelection();
      const quote = selection && !selection.isCollapsed && clone.contains(selection.anchorNode) ? selection.toString().trim() : '';
      session.typing.commit();
      // A text that was changed before is on the page as its copy, unless it was just put back.
      editor.writeNote(editId && clone.isConnected ? clone : block, undefined, quote || undefined);
      stage.render();
    };
    const ask = askLine({
      count: wordings.count,
      change: (to) => {
        wordings.count = wordingsToAsk(to);
        stage.render();
      },
      ask: () => {
        session.typing.commit();
        if (node?.isConnected) wordings.open(node);
        stage.render();
      },
      title: 'Other ways to say it, to compare here',
      disabled: !node || !!editId,
    });
    // With Live on, a text that is done is sent a moment later: that is what the line says.
    const [icon, done] = outbox.live ? ['send', 'Send'] : ['check', 'Done'];
    this.draw(
      this.noteField('What should change about this text?', note, true),
      ask,
      line('code', 'Open in code editor', () => editor.openCode(node?.isConnected ? node : block), `${ALT}click`, true),
      shared > 0 && h('div', { class: 'info' }, h('strong', null, `Also changes ${shared} other ${shared === 1 ? 'place' : 'places'}`)),
      h('div', { class: 'rule' }),
      line(icon, done, () => session.typing.commit(), h('kbd', null, '↵'), true),
    );
  }

  /** The card beside a text that is data. */
  private drawPicked(block: HTMLElement): void {
    const { editor, node } = this;
    if (!this.drawn.changed('sheet', 'picked', block, node)) return;
    const note = (): void => {
      editor.writeNote(block);
      editor.stage.render();
    };
    this.draw(
      h('div', { class: 'info' }, glyph('lock'), 'Data, not written in your code'),
      this.noteField('What should change here?', note),
      line('code', 'Open in code editor', () => editor.openCode(this.node?.isConnected ? this.node : block), `${ALT}click`),
    );
  }

  private draw(...lines: Child[]): void {
    this.sheet.replaceChildren(...solid(lines));
  }

  /** What looks like a field to write a note in, and opens one. */
  private noteField(says: string, open: () => void, keep = false): HTMLElement {
    return h('button', { class: 'field', type: 'button', title: 'Leave a note for the agent', onmousedown: keep && keepCaret, onclick: open }, says);
  }

  place(): boolean {
    const { on, popover, session, spots, stage } = this.editor;
    const about = session.typing.active?.clone ?? popover.subject('wordings') ?? (on ? (this.picked ?? popover.subject('note')) : null);
    this.subject = this.outline.around(about);
    // While another card is open for the same text, this one makes way for it.
    const shown = !!about && !!this.subject && !popover.card && this.sheet.hasChildNodes();
    this.sheetPin.show(shown);
    if (shown) {
      const box = this.sheetPin.el.getBoundingClientRect();
      const at = spots.beside('sheet', about, this.subject!, box, fillsLine(about));
      stage.pins.place(this.sheetPin, about, Math.round(at.left), Math.round(at.top));
      arriveFrom(this.sheet, at, this.subject!, box);
    }
    return on;
  }
}
