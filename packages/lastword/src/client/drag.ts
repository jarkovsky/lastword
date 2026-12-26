/**
 * A press that is a drag only once it has moved. Nothing is cancelled, so a press that stays put still ends in its click.
 */
export class Drag {
  /** A press that is not let go yet: a drag once it has moved. */
  private press: { moved: boolean } | null = null;
  /** Whether the press that just ended was a drag, so that its click is not taken for a press on a button. */
  private dragged = false;

  /** `el` is what is dragged. The click that ends a drag is dropped anywhere in it. */
  constructor(private readonly el: HTMLElement) {
    el.addEventListener(
      'click',
      (event) => {
        if (!this.dragged) return;
        this.dragged = false;
        event.stopPropagation();
        event.preventDefault();
      },
      true,
    );
  }

  /** Whether a press has become a drag that is not let go yet. */
  get moving(): boolean {
    return !!this.press?.moved;
  }

  /**
   * Follows a press. `move` hears how far the element is to go, never out of the window, and `drop` when it is let go there.
   */
  follow(event: PointerEvent, move: (x: number, y: number) => void, drop: () => void): void {
    if (event.button !== 0 || this.press) return;
    for (const running of this.el.getAnimations()) running.cancel();
    const box = this.el.getBoundingClientRect();
    const start = { x: event.clientX, y: event.clientY };
    const press = { moved: false };
    this.press = press;
    const following = new AbortController();
    const followed = { capture: true, signal: following.signal };
    const moved = (now: PointerEvent): void => {
      const dx = now.clientX - start.x;
      const dy = now.clientY - start.y;
      if (!press.moved) {
        if (Math.hypot(dx, dy) < 5) return;
        press.moved = true;
        this.el.classList.add('dragging');
      }
      const within = (value: number, most: number): number => Math.min(Math.max(value, 4), Math.max(4, most));
      const left = within(box.left + dx, document.documentElement.clientWidth - box.width - 4);
      const top = within(box.top + dy, window.innerHeight - box.height - 4);
      move(left - box.left, top - box.top);
    };
    const end = (): void => {
      following.abort();
      this.press = null;
      if (!press.moved) return;
      // The click comes right after the release, in the same turn.
      this.dragged = true;
      window.setTimeout(() => (this.dragged = false), 0);
      drop();
    };
    window.addEventListener('pointermove', moved, followed);
    window.addEventListener('pointerup', end, followed);
    window.addEventListener('pointercancel', end, followed);
  }
}

/** Lets an element that was just put somewhere glide there from `from`, a transform that puts it back where it was seen. */
export function glide(el: HTMLElement, from: string): void {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  el.animate([{ transform: from }, { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2, .9, .3, 1)' });
}
