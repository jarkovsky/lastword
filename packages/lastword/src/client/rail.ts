import { ALT, glyph, h, keepCaret } from './build.js';
import { Drag, glide } from './drag.js';

/** What the editor does with a click: nothing, retype the text, or pin a note. */
export type Mode = 'off' | 'edit' | 'note';

/** Where the person put the tools: at which side edge, and how far down the window their middle is, from 0 to 1. */
interface RailSpot {
  side: 'left' | 'right';
  at: number;
}

/** Where this browser remembers the place the tools were dragged to. */
const STORED = 'lastword:tools';

/**
 * The tools, down a side edge of the window: a button for each mode, one of which is always on. They start on
 * the right edge, over the agent's card. A press on them that moves is a drag: they follow the pointer, and when
 * they are let go they settle at the nearer side edge, as far down as they were dropped. A press that stays put
 * is a press on a tool, as before.
 */
export class Rail {
  readonly el = h('div', { class: 'surface rail', role: 'toolbar', 'aria-label': 'Last Word' });
  /** The mode the buttons were last drawn for. */
  private drawn: Mode | null = null;
  /** Where the tools were last put, from the top of the window. */
  private top = NaN;
  /** Where the person dragged the tools to. Null leaves them where they start. */
  private spot: RailSpot | null = null;
  /** What the tools last kept clear of. */
  private parts: (DOMRect | null)[] = [];
  private readonly drag = new Drag(this.el);

  /**
   * @param pick Switches the editor to a mode.
   * @param cardTop Where the top of the agent's card is when the card is in the bottom corner of a side, else null.
   */
  constructor(
    private readonly pick: (mode: Mode) => void,
    private readonly cardTop: (side: 'left' | 'right') => number | null,
  ) {
    this.el.addEventListener('pointerdown', (event) => this.onRailDown(event));
  }

  /** Puts the tools where the person last put them in this browser. Throws where storage is blocked. */
  restore(): void {
    const spot = JSON.parse(localStorage.getItem(STORED) ?? 'null') as Partial<RailSpot> | null;
    if (spot && (spot.side === 'left' || spot.side === 'right') && typeof spot.at === 'number' && spot.at >= 0 && spot.at <= 1) {
      this.spot = { side: spot.side, at: spot.at };
    }
  }

  /** Draws the tools for the mode that is on. While the editor is hidden they are not there. */
  render(mode: Mode, open: boolean): void {
    this.el.classList.toggle('off', !open);
    if (mode === this.drawn) return;
    this.drawn = mode;
    const modeButton = (to: Mode, name: string, label: string, keys: string): HTMLButtonElement =>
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
          onclick: () => this.pick(to),
        },
        glyph(name),
      );
    this.el.replaceChildren(
      h('div', {
        class: 'grip',
        title: 'Drag to move the tools. Double-click to put them back',
        onmousedown: keepCaret,
        ondblclick: () => this.moveRail(null),
      }),
      modeButton('off', 'pointer', 'Use the page', 'Esc'),
      modeButton('edit', 'type', 'Edit text', `${ALT}E`),
      modeButton('note', 'note', 'Note', `${ALT}N`),
    );
  }

  private onRailDown(event: PointerEvent): void {
    this.drag.follow(
      event,
      (x, y) => (this.el.style.transform = `translate(${x}px, ${y}px)`),
      () => {
        const dropped = this.el.getBoundingClientRect();
        const side = dropped.left + dropped.width / 2 < document.documentElement.clientWidth / 2 ? 'left' : 'right';
        this.moveRail({ side, at: (dropped.top + dropped.height / 2) / window.innerHeight });
      },
    );
  }

  /** Puts the tools where the person wants them, or back where they start, and remembers it in this browser. */
  private moveRail(spot: RailSpot | null): void {
    this.spot = spot && { side: spot.side, at: Math.min(Math.max(spot.at, 0), 1) };
    try {
      if (this.spot) localStorage.setItem(STORED, JSON.stringify(this.spot));
      else localStorage.removeItem(STORED);
    } catch {
      // Not remembered across reloads, nothing else is lost.
    }
    // They glide to their place from where they are seen now, whichever edge that place is at.
    const from = this.el.getBoundingClientRect();
    this.el.classList.add('dragging');
    this.el.style.transform = '';
    this.place(this.parts);
    const to = this.el.getBoundingClientRect();
    this.el.classList.remove('dragging');
    if (from.left !== to.left || from.top !== to.top) glide(this.el, `translate(${from.left - to.left}px, ${from.top - to.top}px)`);
  }

  /**
   * Keeps the tools at their side edge: where the person dragged them, or on the right, half way between
   * the top of the window and the agent's card. There they stay out of the way of `parts`, the text that is
   * being worked on and the cards that belong to it, when those reach under them, as in a narrow window.
   */
  place(parts: (DOMRect | null)[]): void {
    this.parts = parts;
    if (this.drag.moving) return;
    const size = this.el.offsetHeight;
    if (!size) return;
    const spot = this.spot;
    const left = spot?.side === 'left';
    this.el.classList.toggle('left', left);
    // The agent's card is on the bottom edge, and grows upwards when it is opened. In the corner of the tools'
    // side they stay above it; anywhere else it leaves them the whole edge.
    const floor = (this.cardTop(left ? 'left' : 'right') ?? window.innerHeight) - 8;
    const lowest = Math.max(8, floor - size);
    const home = spot ? Math.min(lowest, Math.max(8, Math.round(spot.at * window.innerHeight - size / 2))) : Math.max(8, Math.round((floor - size) / 2));
    const from = this.el.offsetLeft - 8;
    const to = this.el.offsetLeft + this.el.offsetWidth + 8;
    const near = parts.filter((part): part is DOMRect => !!part && part.width > 0 && part.height > 0 && part.right > from && part.left < to);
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
