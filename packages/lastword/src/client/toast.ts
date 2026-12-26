import { h } from './build.js';
import { cornerNow } from './corner.js';
import type { Editor } from './editor.js';

const SHOWN_MS = 4200;

/** One line that says what just happened, for a few seconds, in the middle of the bottom edge. */
export class Toast {
  readonly el = h('div', { class: 'surface toast' });
  private timer = 0;

  constructor(private readonly editor: Editor) {}

  show(message: string): void {
    const { agentCard, launcher, open } = this.editor;
    this.el.textContent = message;
    // Over the agent's card, or the round button, when that is where they are.
    const under = cornerNow() === 'middle' ? (open ? agentCard.el : launcher.el).getBoundingClientRect() : null;
    this.el.style.bottom = under?.height ? `${Math.round(window.innerHeight - under.top + 8)}px` : '';
    this.el.classList.add('on');
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.el.classList.remove('on'), SHOWN_MS);
  }
}
