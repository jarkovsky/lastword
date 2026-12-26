import { ALT, glyph, h, keepCaret } from './build.js';
import { Drag, glide } from './drag.js';
import type { Editor, Mode } from './editor.js';
import type { Part } from './stage.js';
import { thisBrowser } from './storage.js';

/** Where the person put the tools: at which side edge, and how far down the window their middle is, from 0 to 1. */
interface RailSpot {
  side: 'left' | 'right';
  at: number;
}

/** Where the person last put the tools in this browser. */
function keptSpot(): RailSpot | null {
  const [side, at] = (thisBrowser.recall('tools') ?? '').split(' ');
  return (side === 'left' || side === 'right') && Number(at) >= 0 && Number(at) <= 1 ? { side, at: Number(at) } : null;
}

/** The tools, one for each mode, down a side edge of the window: the right one, over the agent's card, until they are dragged. */
export class Rail implements Part {
  readonly el = h('div', { class: 'rail', role: 'toolbar', 'aria-label': 'Last Word' });
  /** The mode the buttons were last drawn for. */
  private drawn: Mode | null = null;
  /** Where the tools were last put, from the top of the window. */
  private top = NaN;
  /** Where the person dragged the tools to. Null leaves them where they start. */
  private spot = keptSpot();
  private readonly drag = new Drag(this.el);

  constructor(private readonly editor: Editor) {
    this.el.addEventListener('pointerdown', (event) => this.onDown(event));
  }

  update(): void {
    const { mode, open } = this.editor;
    this.el.classList.toggle('off', !open);
    if (mode === this.drawn) return;
    this.drawn = mode;
    const tool = (to: Mode, name: string, label: string, keys: string): HTMLButtonElement =>
      h(
        'button',
        {
          class: `tool ${mode === to ? 'on' : ''}`,
          type: 'button',
          'data-mode': to,
          'data-tip': label,
          'data-keys': keys,
          'aria-label': `${label} (${keys})`,
          'aria-pressed': String(mode === to),
          onmousedown: keepCaret,
          onclick: () => this.editor.setMode(to),
        },
        glyph(name),
      );
    this.el.replaceChildren(
      h('div', {
        class: 'grip',
        title: 'Drag to move the tools. Double-click to put them back',
        onmousedown: keepCaret,
        ondblclick: () => this.move(null),
      }),
      tool('off', 'pointer', 'Use the page', 'Esc'),
      tool('edit', 'type', 'Edit text', `${ALT}E`),
      tool('note', 'note', 'Note', `${ALT}N`),
    );
  }

  private onDown(event: PointerEvent): void {
    this.drag.follow(
      event,
      (x, y) => (this.el.style.transform = `translate(${x}px, ${y}px)`),
      () => {
        const dropped = this.el.getBoundingClientRect();
        const side = dropped.left + dropped.width / 2 < document.documentElement.clientWidth / 2 ? 'left' : 'right';
        this.move({ side, at: (dropped.top + dropped.height / 2) / window.innerHeight });
      },
    );
  }

  /** Puts the tools where the person wants them, or back where they start. They glide there from where they are seen. */
  private move(spot: RailSpot | null): void {
    this.spot = spot && { side: spot.side, at: Math.min(Math.max(spot.at, 0), 1) };
    thisBrowser.remember('tools', this.spot && `${this.spot.side} ${this.spot.at}`);
    const from = this.el.getBoundingClientRect();
    this.el.classList.add('dragging');
    this.el.style.transform = '';
    this.settle();
    const to = this.el.getBoundingClientRect();
    this.el.classList.remove('dragging');
    if (from.left !== to.left || from.top !== to.top) glide(this.el, `translate(${from.left - to.left}px, ${from.top - to.top}px)`);
  }

  place(): void {
    // Not in the middle of a scroll: the tools would chase the text up and down the window.
    if (this.editor.stage.pins.settled && !this.drag.moving) this.settle();
  }

  /** Puts the tools at their side edge, out of the way of the text that is worked on and its cards, as in a narrow window. */
  private settle(): void {
    const { agentCard, popover, textTool } = this.editor;
    // Measured on the pins: a card is scaled as it comes in, and the tools would move with it.
    const cards = [textTool.sheetPin, popover.pin].filter((pin) => pin.shown).map((pin) => pin.el.getBoundingClientRect());
    const parts = [...cards, ...(textTool.subject ? [textTool.subject] : [])];
    const size = this.el.offsetHeight;
    if (!size) return;
    const spot = this.spot;
    const left = spot?.side === 'left';
    this.el.classList.toggle('left', left);
    // They stay above the agent's card when it is in the corner of their side. Anywhere else it leaves them the whole edge.
    const floor = (agentCard.spot.topIn(left ? 'left' : 'right') ?? window.innerHeight) - 8;
    const lowest = Math.max(8, floor - size);
    const home = spot ? Math.min(lowest, Math.max(8, Math.round(spot.at * window.innerHeight - size / 2))) : Math.max(8, Math.round((floor - size) / 2));
    const from = this.el.offsetLeft - 8;
    const to = this.el.offsetLeft + this.el.offsetWidth + 8;
    const near = parts.filter((part) => part.width > 0 && part.height > 0 && part.right > from && part.left < to);
    const covers = (top: number): boolean => near.some((part) => part.bottom > top - 8 && part.top < top + size + 8);
    let top = home;
    if (covers(home)) {
      // Just under or just over one of them, whichever free place is nearest.
      const free = near
        .flatMap((part) => [Math.round(part.bottom + 12), Math.round(part.top - size - 12)])
        .filter((at) => at >= 8 && at + size <= floor && !covers(at))
        .sort((one, other) => Math.abs(one - home) - Math.abs(other - home));
      if (free.length) top = free[0] as number;
    }
    if (top === this.top) return;
    this.top = top;
    this.el.style.top = `${top}px`;
  }
}
