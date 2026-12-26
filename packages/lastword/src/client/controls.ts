import { h, solid } from './build.js';
import { Drawn } from './drawn.js';
import type { Editor } from './editor.js';
import { modelPicker } from './picker.js';
import { startsClaudeCode } from './status.js';
import { EXPLAIN_ATTR } from './tip.js';

/** How the agent works: the model and the effort Claude Code is asked for, and whether changes are sent by themselves. */
export class Controls {
  readonly el = h('div', { class: 'controls' });
  /** Whether the menu for the model and the effort is open. */
  menuOpen = false;
  private readonly drawn = new Drawn();
  /** Whether the menu was there the last time it was drawn: only one that opens comes in with a movement. */
  private menuDrawn = false;
  /** The control (`data-line`) that gets the keyboard once they are drawn again: the one a press gave it to. */
  private focusOn: string | null = null;

  constructor(private readonly editor: Editor) {}

  /** Closes the menu and gives the keyboard back to the button it came from. */
  closeMenu(): void {
    this.menuOpen = false;
    this.focusOn = 'choice';
    this.editor.stage.render();
  }

  /** A press anywhere but in the menu closes it. */
  leaveMenu(event: Event): void {
    if (!this.menuOpen || event.composedPath().some((node) => node instanceof HTMLElement && node.classList.contains('picker'))) return;
    this.menuOpen = false;
    this.editor.stage.render();
  }

  update(): void {
    const { host, outbox, session } = this.editor;
    const { agent } = session.state;
    const own = startsClaudeCode(agent) ? agent.own : undefined;
    if (!own) this.menuOpen = this.menuDrawn = false;
    if (this.drawn.changed('controls', outbox.live, own?.model, own?.effort, !!own, this.menuOpen)) {
      // Drawn again, the control that has the keyboard is another element: that one gets it back.
      const focused = host.root.activeElement;
      if (focused instanceof HTMLElement && this.el.contains(focused)) this.focusOn ??= focused.dataset.line ?? null;
      this.el.replaceChildren(...solid([own && this.picker(own.model, own.effort ?? ''), this.liveSwitch()]));
    }
    if (!this.focusOn) return;
    this.focus(this.focusOn);
    this.focusOn = null;
  }

  private focus(line: string): void {
    this.el.querySelector<HTMLElement>(`[data-line="${CSS.escape(line)}"]`)?.focus({ preventScroll: true });
  }

  private picker(model: string, effort: string): HTMLElement {
    const fresh = this.menuOpen && !this.menuDrawn;
    this.menuDrawn = this.menuOpen;
    return modelPicker({
      model,
      effort,
      open: this.menuOpen,
      fresh,
      pick: (choice, line) => {
        // At once, for a browser that gives no keyboard to a button that is clicked. By the time the choice is drawn, the
        // person may have gone on to another line.
        this.focus(line);
        const { api, session } = this.editor;
        void session.edits.ask(api.setAgent(choice), 'Could not change that.');
      },
      toggle: () => {
        if (this.menuOpen) return this.closeMenu();
        this.menuOpen = true;
        this.focusOn = `model:${model}`;
        this.editor.stage.render();
      },
    });
  }

  private liveSwitch(): HTMLElement {
    const { outbox } = this.editor;
    return h(
      'button',
      {
        class: `switch ${outbox.live ? 'on' : ''}`,
        type: 'button',
        role: 'switch',
        'aria-checked': String(outbox.live),
        [EXPLAIN_ATTR]: 'live',
        'data-line': 'live',
        onclick: () => outbox.setLive(!outbox.live),
      },
      h('i'),
      'Live',
    );
  }
}
