import type { Edit } from '../shared/protocol.js';
import { h } from './build.js';
import type { Editor } from './editor.js';
import type { Part } from './stage.js';
import { changesOf, startsClaudeCode } from './status.js';
import { thisBrowser } from './storage.js';

/** How long after a change Live sends it. */
const LIVE_AFTER_MS = 700;

/** What goes to the agent, and when: on Send, or with Live a moment after each change. */
export class Outbox implements Part {
  live = thisBrowser.recall('live') === '1';
  /** Edits the person took back, which Live leaves alone until they are sent by hand. */
  readonly held = new Set<string>();
  private timer = 0;

  constructor(private readonly editor: Editor) {}

  /** The changes that were not sent yet. */
  get waiting(): Edit[] {
    return changesOf(this.editor.session.state).filter((edit) => edit.status === 'pending');
  }

  async send(only?: string[]): Promise<void> {
    const { session, agentCard, stage } = this.editor;
    if (!session.typing.active && !session.state.edits.some((edit) => edit.status === 'pending')) return;
    const handed = await session.send(only);
    if (!only) this.held.clear();
    const { agent } = session.state;
    // What went straight into the code needs nobody. For the rest, the agent's card says why nobody takes it.
    if (handed > 0 && !(agent.waiting || agent.connected || startsClaudeCode(agent))) agentCard.show('agent');
    stage.render();
  }

  setLive(on: boolean): void {
    this.live = on;
    thisBrowser.remember('live', on ? '1' : '0');
    this.held.clear();
    this.editor.stage.render();
  }

  /** With Live on, sends what the person just changed once they are done with it. */
  update(): void {
    if (!this.live || this.timer || !this.toSendNow.length) return;
    this.timer = window.setTimeout(() => {
      this.timer = 0;
      const kind = this.editor.popover.card?.kind;
      // Not in the middle of typing: what ends that asks again.
      if (!this.live || this.editor.session.typing.active || kind === 'note' || kind === 'wordings') return;
      const ids = this.toSendNow;
      if (ids.length) void this.send(ids);
    }, LIVE_AFTER_MS);
  }

  private get toSendNow(): string[] {
    return this.waiting.filter((edit) => !this.held.has(edit.id)).map((edit) => edit.id);
  }

  /** What Live does, said when the pointer rests on its switch. */
  explain(): HTMLElement {
    const mode = (on: boolean, text: string): HTMLElement => h('div', { class: `mode ${this.live === on ? 'now' : ''}` }, h('b', null, on ? 'On' : 'Off'), h('span', null, text));
    return h(
      'div',
      null,
      h('strong', null, this.live ? 'Live is on' : 'Live is off'),
      mode(true, 'Each change is sent a moment after you make it.'),
      mode(false, 'Changes wait in the list until you press Send. Nothing touches the code before that.'),
      h(
        'p',
        null,
        this.editor.session.state.writes === false
          ? 'Once sent, every change goes to the agent: this dev server writes nothing itself.'
          : 'Once sent, a plain change of words is written into the code by the dev server itself. Anything else goes to the agent.',
      ),
    );
  }
}
