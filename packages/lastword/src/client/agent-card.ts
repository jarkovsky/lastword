import { MOD, glyph, h, solid } from './build.js';
import { CardHead } from './card-head.js';
import { ChangesList } from './changes-list.js';
import { Composer } from './composer.js';
import { Controls } from './controls.js';
import { Conversation } from './conversation.js';
import { DockPlace } from './dock-place.js';
import { Drawn } from './drawn.js';
import type { Editor } from './editor.js';
import type { Part } from './stage.js';
import { tally } from './status.js';
import { thisTab } from './storage.js';

/** What the card shows over its first line when it is open. */
type Panel = 'changes' | 'agent';

/** The agent's card, on the bottom edge: how the work stands, what waits to be sent, the conversation and a place to write. */
export class AgentCard implements Part {
  readonly el: HTMLElement;
  /** Where it sits on the bottom edge, and moving it there by its head. */
  readonly spot: DockPlace;
  readonly controls: Controls;
  readonly composer: Composer;
  panel: Panel | null = null;
  private readonly head: CardHead;
  private readonly changes: ChangesList;
  private readonly conversation: Conversation;
  private readonly send = h('div');
  private readonly drawn = new Drawn();

  constructor(private readonly editor: Editor) {
    this.head = new CardHead(editor);
    this.changes = new ChangesList(editor);
    this.conversation = new Conversation(editor);
    this.controls = new Controls(editor);
    this.composer = new Composer(editor, this.controls.el);
    this.el = h('div', { class: 'dock' }, this.head.el, h('div', { class: 'thread' }, this.changes.el, this.conversation.el), this.send, this.composer.el);
    this.spot = new DockPlace(editor, this.el, this.head.el);
    const kept = thisTab.recall('panel');
    if (editor.open && (kept === 'changes' || kept === 'agent')) this.panel = kept;
    // It grows when it is opened and when a long message is typed: the tools make room.
    new ResizeObserver(() => {
      this.head.fit();
      editor.stage.wake();
    }).observe(this.el);
  }

  /** Its box while it is in sight. */
  get box(): DOMRect | null {
    return this.el.offsetHeight ? this.el.getBoundingClientRect() : null;
  }

  /** Opens one of its parts, or closes it. It stays that way from page to page, in this tab. */
  show(panel: Panel | null): void {
    this.panel = panel;
    thisTab.remember('panel', panel);
  }

  toggle(panel: Panel): void {
    this.show(this.panel === panel ? null : panel);
    // Whoever opens the conversation can write at once. Not left to the next drawing, which waits for the button to be let go.
    if (this.panel === 'agent') this.composer.focus();
    this.editor.stage.render();
  }

  /** The list stays open beside what is opened from it, but lets go of the keyboard: Enter is the card's then, not the row's. */
  leaveList(): void {
    const focused = this.editor.stage.root.activeElement;
    if (focused instanceof HTMLElement && this.changes.el.contains(focused)) focused.blur();
  }

  update(): void {
    const { open, session } = this.editor;
    const changes = tally(session.state);
    const { edits, pending, sent, moving, checking, bad, toPick, decide } = changes;
    // When all that is left is what has landed, the first line has the one button that clears it.
    const clears = !!edits.length && !(bad || pending || sent || moving || checking || toPick || decide);
    this.spot.place();
    this.el.classList.toggle('on', open);
    this.el.classList.toggle('open', !!this.panel);
    this.head.update(changes, clears);
    this.drawSend(!!pending, session.state.writes !== false);
    this.controls.update();
    if (this.drawn.changed('panel', this.panel) && this.panel) {
      this.conversation.reopen();
      this.changes.el.style.display = this.panel === 'changes' ? '' : 'none';
      this.conversation.el.style.display = this.panel === 'agent' ? '' : 'none';
    }
    if (this.panel === 'changes') this.changes.update(edits, clears);
    else if (this.panel) this.conversation.update();
  }

  /** The button that sends the changes. How many there are is said on the first line. */
  private drawSend(waiting: boolean, writes: boolean): void {
    if (!this.drawn.changed('send', waiting, writes)) return;
    const title = `Send (${MOD}↵). ${writes ? 'A plain text change is written into the code at once; the rest goes to the agent' : 'Everything goes to the agent'}`;
    const send = h('button', { class: 'send', type: 'button', title, onclick: () => void this.editor.outbox.send() }, glyph('send'), h('span', { class: 'label' }, 'Send'), h('kbd', null, `${MOD}↵`));
    this.send.replaceChildren(...solid([waiting && send]));
  }

  /** While it is open the tools follow it as it grows. */
  place(): boolean {
    return !!this.panel;
  }
}
