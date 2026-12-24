import type { VariationRequest } from '../shared/protocol.js';
import { type Child, counter, glyph, h, line, solid, tool } from './build.js';
import type { Pop } from './card.js';
import { fillsLine, normalize, randomId, rectOf, textNodesIn } from './dom.js';
import type { Pin } from './pins.js';
import { type Session, UNREACHABLE } from './session.js';
import { startsClaudeCode } from './status.js';

/**
 * Other ways to say a text, which an agent writes when the person asks, tried on in the text itself one at a time,
 * by the arrow keys or the buttons of their card. They are kept until one is used or the person says no to all of
 * them: closing the card only puts them aside. The card keeps its buttons in place and changes only what they say,
 * so the keyboard stays on the one it is on. It needs of the editor only the popover it is drawn in and a way to say
 * something (`WordingsHost`), so it stands apart from it.
 */

/** How many other wordings are asked for at once: from two to eight. */
export const wordingsToAsk = (count: number): number => Math.min(8, Math.max(2, count));

/** What the card of other wordings needs of the editor. */
export interface WordingsHost {
  openPopover(pop: Pop, extra: string, ...content: Child[]): void;
  closePopover(): void;
  render(): void;
  toast(message: string): void;
}

/** The card of other wordings of a text, and how many the person asks for. */
export class Wordings {
  /** How many other wordings are asked for. */
  wordingCount = 4;

  constructor(
    private readonly session: Session,
    private readonly popPin: Pin,
    private readonly editor: WordingsHost,
  ) {}

  /**
   * Other ways to say a text, tried on in the text itself. They are kept until one is used
   * or the person says no to all of them: closing the card only puts them aside.
   */
  openWordings(node: Text, kept?: VariationRequest): void {
    const parent = node.parentElement;
    if (!parent) return;
    const original = node.data;
    // A text that is all there is in its block is shown as that block, like the card it was asked from.
    const whole = fillsLine(parent) && textNodesIn(parent).length === 1;
    let count = kept ? wordingsToAsk(kept.count) : this.wordingCount;
    let requestId: string | null = kept?.id ?? null;
    /** 0 is the text as it was; 1 and up are the agent's. */
    let index = 0;
    let shownFor: string | null = null;

    const where = h('span', { class: 'where' });
    const state = h('span', { class: 'state' });
    const previous = tool('Previous (←)', [glyph('left')], () => move(-1));
    const next = tool('Next (→)', [glyph('right')], () => move(1));
    const useIt = tool('Use this wording (↵)', ['Use this', h('kbd', null, '↵')], () => use(), 'primary');
    const row = h('div', { class: 'row1' });
    // The buttons that step through the wordings are put in the row once, not again on every render:
    // a button taken out of the page, if only for a moment, loses the keyboard.
    const stepping = [previous, where, next, h('span', { class: 'grow' }), useIt];
    const input = h('input', { class: 'field', type: 'text', placeholder: 'Shorter, warmer, more direct…', 'aria-label': 'What the other wordings should be like' });
    const again = h('div', { class: 'do' });

    const request = (): VariationRequest | undefined => (requestId ? this.session.state.variations.find((item) => item.id === requestId) : undefined);
    const options = (): string[] => {
      const found = request();
      return found?.status === 'done' ? found.options : [];
    };
    const show = (): void => {
      const found = request();
      const agent = this.session.state.agent;
      const list = options();
      if (list.length) {
        if (shownFor !== requestId) {
          shownFor = requestId;
          index = 1;
        }
        if (index > list.length) index = list.length;
        if (node.isConnected) this.session.tryOn(node, index === 0 ? original : list[index - 1]);
        where.textContent = index === 0 ? 'Original' : `${index} / ${list.length}`;
        useIt.disabled = index === 0;
        if (row.firstChild !== previous) row.replaceChildren(...stepping);
        return;
      }
      this.session.tryOn(null);
      const waiting = !found || found.status === 'waiting' || found.status === 'working';
      const taker = found?.status === 'working' || agent.waiting || startsClaudeCode(agent);
      state.className = `state ${waiting ? '' : 'error'}`;
      state.replaceChildren(
        ...solid([
          waiting && taker ? h('span', { class: 'spinner' }) : null,
          !waiting
            ? (found?.result ?? 'The agent came back with nothing.')
            : taker
              ? 'Writing other ways to say it…'
              : 'No agent is there to write them. The agent’s card says why.',
        ]),
      );
      row.replaceChildren(state);
    };
    const move = (by: number): void => {
      const total = options().length;
      if (!total) return;
      index = (index + by + total + 1) % (total + 1);
      show();
    };
    /** The wordings are done with: they are dropped, and so is their card. */
    const done = (): void => {
      if (requestId) this.session.cancelVariations(requestId);
      this.editor.closePopover();
      this.editor.render();
    };
    const use = (): void => {
      const list = options();
      const chosen = index > 0 ? list[index - 1] : undefined;
      if (chosen === undefined) return;
      if (node.isConnected) this.session.applySuggestion(node, chosen);
      // One was picked: the others are done with.
      done();
    };
    const ask = (): void => {
      if (requestId) this.session.cancelVariations(requestId);
      this.session.tryOn(null);
      requestId = randomId();
      const section = parent.closest('section, article, main, header, footer, form, dialog, nav') ?? parent.parentElement ?? parent;
      const asked: VariationRequest = {
        id: requestId,
        page: this.session.page,
        target: this.session.targetOf(parent),
        text: original,
        count,
        instruction: input.value.trim(),
        surroundings: normalize(section.textContent ?? '').slice(0, 1500),
        status: 'waiting',
        options: [],
        createdAt: Date.now(),
      };
      show();
      void this.session.requestVariations(asked).catch(() => this.editor.toast(UNREACHABLE));
    };
    const setCount = (to: number): void => {
      count = wordingsToAsk(to);
      this.wordingCount = count;
      again.replaceChildren(h('button', { class: 'go', type: 'button', onclick: ask }, glyph('layers'), h('span', { class: 'label' }, 'Ask again')), counter(count, setCount));
    };
    setCount(count);
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      ask();
      input.blur();
    });
    // A button that was clicked would keep the keyboard, and Enter would press it again
    // where the person means "use this".
    const letGo = (event: Event): void => {
      if (!(event.target instanceof HTMLInputElement)) (this.popPin.root.activeElement as HTMLElement | null)?.blur();
    };
    row.addEventListener('click', letGo);
    again.addEventListener('click', letGo);

    this.editor.openPopover(
      {
        kind: 'wordings',
        element: parent,
        rect: () => (node.isConnected ? rectOf(whole ? parent : node) : null),
        wide: whole,
        update: show,
        request: () => requestId,
        close: () => this.session.tryOn(null),
        key: (event) => {
          if (event.metaKey || event.ctrlKey || event.altKey) return false;
          if (event.key === 'ArrowLeft') move(-1);
          else if (event.key === 'ArrowRight') move(1);
          else if (event.key === 'Enter') use();
          else return false;
          return true;
        },
      },
      'sheet wordings',
      input,
      row,
      again,
      h('div', { class: 'rule' }),
      line('x', 'Keep the original', done),
      line('clock', 'Decide later', () => {
        this.editor.closePopover();
        this.editor.render();
      }, h('kbd', null, 'esc')),
    );
    if (kept) {
      input.value = kept.instruction;
      show();
    } else {
      ask();
    }
  }
}
