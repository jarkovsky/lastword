import type { VariationRequest } from '../shared/protocol.js';
import { UNREACHABLE } from './api.js';
import { bringInSight } from './bounds.js';
import { button, h, solid } from './build.js';
import { ORIGINAL_TITLE, askLine, drawTab, flipHint, showsOriginal, stepOf, versionTab } from './choices.js';
import { fillsLine, normalize, randomId, rectOf, textNodesIn } from './dom.js';
import type { Editor } from './editor.js';
import { whenReleased } from './held.js';
import { type Room, measureRoom, roomNow } from './room.js';
import type { Session } from './session.js';
import { startsClaudeCode } from './status.js';

/**
 * Versions of a text, which an agent writes when the person asks. They are tried on in the text itself, and kept until
 * one is used or the person keeps the original: closing their card only puts them aside.
 */
export class Wordings {
  private wanted = 4;

  constructor(readonly editor: Editor) {}

  /** How many are asked for at once: from two to eight. */
  get count(): number {
    return this.wanted;
  }

  set count(count: number) {
    this.wanted = Math.min(8, Math.max(2, count));
  }

  /** Opens the card on versions that are `kept`, or asks for new ones. */
  open(node: Text, kept?: VariationRequest): void {
    if (node.parentElement) new WordingsCard(this, node, node.parentElement, kept).open();
  }

  /** Shows the versions that wait for a text, on the page that has it. */
  reveal(request: VariationRequest): void {
    const { agentCard, elsewhere, session, stage, toast } = this.editor;
    if (request.page !== session.page) return elsewhere.goTo(request.page, request.id);
    const node = session.finder.textFor(request);
    if (node) {
      if (node.parentElement) bringInSight(node.parentElement, agentCard.box);
      agentCard.leaveList();
      this.open(node, request);
    } else {
      session.edits.cancelVariations(request.id);
      toast.show('That text is no longer on this page, so its versions were cleared.');
    }
    stage.render();
  }
}

class WordingsCard {
  private readonly original: string;
  /** Whether the text is all its block holds, and the block fills its line. The card then goes where the text's own card stood. */
  private readonly whole: boolean;
  private count: number;
  private requestId: string | null;
  /** The version on show: 0 is the original. */
  private index = 0;
  /** The request whose first version was put on show. */
  private shownFor: string | null = null;
  /** Stops waiting for the key or the button that shows the original, while it is held. */
  private looking: (() => void) | null = null;
  private room: Room | null = null;
  private roomFor = '';

  private readonly tabs = h('div', { class: 'tabs' });
  private readonly says = h('div', { class: 'says' });
  private readonly use = button('Use this one', () => this.useIt(), 'primary', []);
  private readonly wish = h('input', { class: 'field', type: 'text', placeholder: 'Shorter, warmer, more direct…', 'aria-label': 'What the versions should be like' });
  private readonly again = h('div');

  constructor(
    private readonly wordings: Wordings,
    private readonly node: Text,
    private readonly parent: HTMLElement,
    kept?: VariationRequest,
  ) {
    this.original = node.data;
    this.whole = fillsLine(parent) && textNodesIn(parent).length === 1;
    this.count = kept?.count ?? wordings.count;
    this.requestId = kept?.id ?? null;
    this.wish.value = kept?.instruction ?? '';
    this.use.append(h('kbd', null, '↵'));
  }

  private get session(): Session {
    return this.wordings.editor.session;
  }

  private get request(): VariationRequest | undefined {
    return this.session.state.variations.find((request) => request.id === this.requestId);
  }

  private get versions(): string[] {
    const { request } = this;
    return request?.status === 'done' ? request.options : [];
  }

  open(): void {
    this.drawAgain();
    this.wish.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      this.ask();
    });
    this.wordings.editor.popover.open(
      {
        kind: 'wordings',
        element: this.parent,
        rect: () => this.rect(),
        anchor: () => this.room?.anchor ?? null,
        wide: this.whole,
        update: () => this.update(),
        request: () => this.requestId,
        close: () => {
          this.looking?.();
          this.session.overlay.tryOn(null);
        },
        key: (event) => this.key(event),
      },
      'sheet wordings',
      h('div', { class: 'versions' }, this.tabs, this.says, h('div', { class: 'actions' }, button('Keep the original', () => this.done('Original kept')), h('span', { class: 'grow' }), this.use)),
      h('div', { class: 'rule' }),
      this.wish,
      this.again,
    );
    if (this.requestId) this.update();
    else this.ask();
  }

  /** Where the text is, with the room its longest version takes, so that the card holds still whichever is on show. */
  private rect(): DOMRect | null {
    if (!this.node.isConnected) return null;
    const about = JSON.stringify([window.innerWidth, this.versions]);
    if (this.roomFor !== about || !this.room?.anchor.isConnected) {
      this.roomFor = about;
      this.room = measureRoom(this.session, this.node, [this.original, ...this.versions], () => (this.whole ? this.parent.getBoundingClientRect() : rectOf(this.node)));
    }
    return this.room && roomNow(this.room);
  }

  private update(): void {
    const { versions } = this;
    if (versions.length && this.shownFor !== this.requestId) {
      this.shownFor = this.requestId;
      this.index = 1;
    }
    this.index = Math.min(this.index, versions.length);
    const shown = this.looking ? 0 : this.index;
    if (!versions.length) this.session.overlay.tryOn(null);
    else if (this.node.isConnected) this.session.overlay.tryOn(this.node, shown ? versions[shown - 1] : this.original);

    this.drawTabs(shown);
    this.use.disabled = !this.index;
    const problem = this.problem();
    this.says.classList.toggle('error', !!problem);
    this.says.replaceChildren(...solid(versions.length ? flipHint() : problem ? [problem] : [h('span', { class: 'spinner' }), `Writing ${this.count} versions…`]));
  }

  /** The tabs stay the ones they are while their number does, so that the keyboard stays on the one it is on. */
  private drawTabs(shown: number): void {
    const { versions } = this;
    const total = versions.length || this.count;
    const looks = Array.from({ length: total + 1 }, (_, number) => ({
      on: number === shown,
      disabled: !versions.length && number > 0,
      busy: !versions.length && number > 0 && !this.problem(),
      title: number ? (versions[number - 1] ?? 'Being written') : ORIGINAL_TITLE,
    }));
    if (this.tabs.childElementCount === looks.length) {
      looks.forEach((look, number) => drawTab(this.tabs.children[number] as HTMLButtonElement, look));
      return;
    }
    const actions = {
      show: (number: number) => this.show(number),
      look: (released: (ms: number) => void) => this.look('mouse', released),
    };
    this.tabs.replaceChildren(...looks.map((look, number) => versionTab(number, look, actions)));
  }

  /** Why there is nothing to show and nothing to wait for, in words for the person. */
  private problem(): string | null {
    const { request } = this;
    if (request?.status === 'done' && request.options.length) return null;
    if (request?.status === 'done' || request?.status === 'failed') return request.result ?? 'The agent came back with nothing.';
    const { agent } = this.session.state;
    const taken = request?.status === 'working' || agent.waiting || startsClaudeCode(agent);
    return taken ? null : 'No agent is there to write them. The agent’s card says why.';
  }

  private show(number: number): void {
    // Pressed with the mouse, a tab takes the keyboard from the field, so that the arrow keys and Enter are the card's.
    const focused = this.wordings.editor.popover.pin.root.activeElement;
    if (focused === this.wish) this.wish.blur();
    this.index = number;
    this.update();
  }

  /** Shows the original for as long as `by`, the mouse or a key, is held. */
  private look(by: string, released: (ms: number) => void = () => undefined): void {
    if (this.looking || !this.versions.length) return;
    const since = performance.now();
    this.looking = whenReleased(by, () => {
      this.looking = null;
      released(performance.now() - since);
      this.update();
    });
    this.update();
  }

  private key(event: KeyboardEvent): boolean {
    const step = stepOf(event);
    const total = this.versions.length;
    if (step && total) this.show((this.index + step + total + 1) % (total + 1));
    else if (showsOriginal(event)) this.look(event.key);
    else if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.altKey) this.useIt();
    else return !!step;
    return true;
  }

  private useIt(): void {
    const chosen = this.versions[this.index - 1];
    if (chosen === undefined) return;
    if (this.node.isConnected) this.session.typing.replace(this.node, chosen);
    this.done('Picked');
  }

  /** The versions are done with: they are dropped, and so is their card. */
  private done(how: string): void {
    const { decisions, popover, stage } = this.wordings.editor;
    const { request } = this;
    if (this.requestId) this.session.edits.cancelVariations(this.requestId);
    popover.close();
    if (request) decisions.picked(request, how);
    stage.render();
  }

  private ask(): void {
    if (this.requestId) this.session.edits.cancelVariations(this.requestId);
    this.session.overlay.tryOn(null);
    this.index = 0;
    this.requestId = randomId();
    // What was asked for is written: the arrow keys and Enter are the card's now.
    this.wish.blur();
    const section = this.parent.closest('section, article, main, header, footer, form, dialog, nav') ?? this.parent.parentElement ?? this.parent;
    const request: VariationRequest = {
      id: this.requestId,
      page: this.session.page,
      target: this.session.finder.targetOf(this.parent),
      text: this.original,
      count: this.count,
      instruction: this.wish.value.trim(),
      surroundings: normalize(section.textContent ?? '').slice(0, 1500),
      status: 'waiting',
      options: [],
      createdAt: Date.now(),
    };
    this.update();
    void this.wordings.editor.api.requestVariations(request).catch(() => this.wordings.editor.toast.show(UNREACHABLE));
  }

  private drawAgain(): void {
    this.again.replaceChildren(
      askLine({
        label: 'Ask again',
        title: 'Other versions, in place of these',
        count: this.count,
        change: (to) => {
          this.wordings.count = to;
          this.count = this.wordings.count;
          this.drawAgain();
        },
        ask: () => this.ask(),
      }),
    );
  }
}
