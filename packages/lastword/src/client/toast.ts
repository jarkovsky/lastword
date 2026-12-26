import { h } from './build.js';
import type { Editor } from './editor.js';

const SHOWN_MS = 4200;

/** One line that says what just happened, for a few seconds, in the middle of the bottom edge. */
export class Toast {
  readonly el = h('div', { class: 'surface toast', role: 'status' });
  private timer = 0;

  constructor(private readonly editor: Editor) {}

  show(message: string): void {
    const { agentCard, launcher, open } = this.editor;
    this.el.textContent = message;
    this.el.classList.add('on');
    // Over the agent's card, or the round button, when that is in the way: in the middle, or in the corner of a narrow window.
    const under = (open ? agentCard.el : launcher.el).getBoundingClientRect();
    const middle = document.documentElement.clientWidth / 2;
    const half = this.el.offsetWidth / 2 + 8;
    const meets = under.height > 0 && under.left < middle + half && under.right > middle - half;
    this.el.style.bottom = meets ? `${Math.round(window.innerHeight - under.top + 8)}px` : '';
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.el.classList.remove('on'), SHOWN_MS);
  }
}
