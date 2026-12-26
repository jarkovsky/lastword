import { glyph, h, solid } from './build.js';
import { MODE_ATTR, inUi } from './dom.js';
import type { Editor } from './editor.js';
import { HOVER_EVENTS, cancelsDefault } from './events.js';
import { Outline } from './outline.js';
import type { Pin } from './pins.js';
import type { Part } from './stage.js';
import { type Target, isText, nameOf, targetAt } from './target.js';

/** What a press on the page is made of besides `mousedown`, which starts an edit, and what else a page could act on. */
const PRESSES = ['click', 'auxclick', 'dblclick', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'touchend', 'submit', 'dragstart', 'drop', 'contextmenu'];

/** The pointer on the page while a mode is on: what it is over, what the cursor and the label say of it, and what a press does. */
export class Pointing implements Part {
  private readonly outline: Outline;
  private readonly label = h('div', { class: 'tag' });
  private readonly labelPin: Pin;
  private target: Target | null = null;
  /** What is said of the target, once it is known. */
  private says: { text: string; locked: boolean } | null = null;
  private cursor: string | null = null;
  /** Where the pointer was last seen, while it is over the page. */
  private at: { x: number; y: number } | null = null;
  /** Whether the page was moving the last time things were placed. */
  private wasMoving = false;

  constructor(private readonly editor: Editor) {
    const { pins } = editor.stage;
    this.outline = new Outline(pins, 1, 'hover');
    this.labelPin = pins.create(3, { clipped: true });
    this.labelPin.root.append(this.label);

    const capture = { capture: true };
    window.addEventListener('mousemove', (event) => this.onMove(event), capture);
    document.documentElement.addEventListener('mouseleave', () => (this.at = null));
    window.addEventListener('mousedown', (event) => this.onDown(event), capture);
    for (const type of PRESSES) window.addEventListener(type, (event) => this.onPress(event), capture);
    // A menu that moves the focus to what the pointer is over would take the keyboard from the text being typed.
    const unheard = (event: Event): void => {
      if (editor.on && !inUi(event.target as Node)) event.stopPropagation();
    };
    for (const type of HOVER_EVENTS) window.addEventListener(type, unheard, capture);
  }

  /** Starts anew in the mode that was switched to. */
  reset(): void {
    this.target = this.says = null;
    const { mode } = this.editor;
    this.showCursor(mode === 'off' ? null : mode === 'note' ? 'note' : 'pick');
  }

  /** Forgets what the pointer was over, as when it is what is being retyped now. */
  leave(): void {
    this.point(null);
  }

  /**
   * Says on the page's root element what the pointer would do, which the page's style sheet turns into a cursor. On a
   * page the server rendered, React hydrates that element too: `place` asks again until it has.
   */
  private showCursor(cursor: string | null): void {
    this.cursor = cursor;
    const root = document.documentElement;
    if (root.getAttribute(MODE_ATTR) === cursor) return;
    if (cursor === null) root.removeAttribute(MODE_ATTR);
    else if (this.editor.session.hydration.settledFor(root)) root.setAttribute(MODE_ATTR, cursor);
  }

  private onMove(event: MouseEvent): void {
    this.at = { x: event.clientX, y: event.clientY };
    if (!this.editor.on) return;
    const elsewhere = inUi(event.target as Node) || this.editor.textTool.typedIn(event);
    this.point(elsewhere ? null : targetAt(event.clientX, event.clientY));
  }

  /** After a scroll the pointer is over something else, though it did not move and no event says so. */
  private pointAgain(): void {
    if (!this.editor.on || !this.at) return;
    const { x, y } = this.at;
    const under = document.elementFromPoint(x, y);
    const elsewhere = !under || inUi(under) || this.editor.session.typing.active?.clone.contains(under);
    this.point(elsewhere ? null : targetAt(x, y));
  }

  private point(found: Target | null): void {
    const { mode, session, stage, textTool } = this.editor;
    // Retyping is for text. Anything can carry a note.
    const target = found && mode === 'edit' && !isText(found) ? null : found;
    if (target?.block === this.target?.block && target?.node === this.target?.node) return;
    this.target = target;
    this.says = null;
    stage.wake();
    if (mode === 'note') {
      this.showCursor('note');
      if (target) this.says = { text: `Note on ${nameOf(target.block)}`, locked: false };
      return;
    }
    if (!target || target.block === textTool.picked) return this.showCursor('pick');
    this.showCursor('text');
    const { node } = target;
    if (!node) return;
    const tell = (kind: string | undefined): void => {
      if (this.target?.node !== node || kind !== 'data') return;
      this.says = { text: 'Data, not written in your code', locked: true };
      this.showCursor('locked');
      stage.wake();
    };
    const known = session.sources.known(node);
    if (known) tell(known.kind);
    else void session.sources.resolve([node]).then((resolved) => tell(resolved.get(node)?.kind));
  }

  private onDown(event: MouseEvent): void {
    const { editor } = this;
    const { agentCard, popover, session, stage, textTool, trials } = editor;
    agentCard.controls.leaveMenu(event);
    if (inUi(event.target as Node)) return;
    if (!editor.on) {
      // Back on the page, the card of a marker closes, but not that of a version being tried: the page is there to try it on.
      if (popover.card && !trials.onCard) {
        popover.close();
        stage.render();
      }
      return;
    }
    event.stopPropagation();
    if (textTool.typedIn(event)) {
      // The browser places the caret.
      popover.close();
      return;
    }
    event.preventDefault();
    if (event.button !== 0) return;
    popover.close();
    agentCard.show(null);
    const at = { x: event.clientX, y: event.clientY };
    const target = targetAt(at.x, at.y);
    session.typing.commit();
    textTool.drop();
    if (target && !event.altKey && editor.mode === 'edit') return void textTool.start(target, at);
    if (target && event.altKey) void editor.openCode(target.node ?? target.block);
    else if (target) editor.writeNote(target.block);
    stage.render();
  }

  /** While a mode is on, links do not navigate and buttons do not fire. */
  private onPress(event: Event): void {
    if (!this.editor.on || inUi(event.target as Node)) return;
    event.stopPropagation();
    if (cancelsDefault(event.type, !!this.editor.textTool.typedIn(event))) event.preventDefault();
  }

  place(): void {
    const { on, popover, session, spots, stage, textTool } = this.editor;
    this.showCursor(this.cursor);
    const moving = !stage.pins.settled;
    if (this.wasMoving && !moving) this.pointAgain();
    this.wasMoving = moving;

    const block = on ? this.target?.block : null;
    const picked = !!block && (block === textTool.picked || block === popover.subject('note'));
    const rect = this.outline.around(picked ? null : block);
    this.outline.el.classList.toggle('locked', !!this.says?.locked);
    if (!block || !rect || !this.says || session.typing.active) {
      return this.labelPin.show(false);
    }
    const { text, locked } = this.says;
    if (this.label.dataset.text !== text) {
      this.label.dataset.text = text;
      this.label.classList.toggle('locked', locked);
      this.label.replaceChildren(...solid([locked && glyph('lock'), text]));
    }
    const above = spots.decide('tag', block, () => rect.top - 27 > 4);
    stage.pins.place(this.labelPin, block, Math.max(4, rect.left - 4), above ? rect.top - 27 : rect.bottom + 7);
  }
}
