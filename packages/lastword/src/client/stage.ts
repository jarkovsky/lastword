import { h } from './build.js';
import { STYLE_ATTR, cloneOf } from './dom.js';
import type { Editor } from './editor.js';
import { type Host, dresser } from './host.js';
import { Movement } from './movement.js';
import { Pins } from './pins.js';
import { css, pageCss } from './styles.js';
import { Tips } from './tip.js';

/** How long the parts are still placed on every frame after something moved. */
const MOMENT_MS = 200;
/** How often a page that is still is looked at, for what nothing tells of: a style sheet that a script changes, say. */
const GLANCE_MS = 250;

/** A part of the editor's interface. */
export interface Part {
  /** Something changed: draws again what shows it. */
  update?(): void;
  /** Puts what it drew in its place. */
  place?(): void;
}

/** What keeps the editor still for as long as a button is held. */
interface Hold {
  place(): void;
  end(redraw?: boolean): void;
}

/** The one place that decides when what the editor shows is drawn and placed. */
export class Stage {
  readonly pins: Pins;
  readonly tips: Tips;
  /** Drawn and placed in this order. */
  parts: Part[] = [];
  /** While something holds the editor still, nothing is drawn again or put somewhere else. */
  hold: Hold | null = null;

  private readonly movement = new Movement(
    () => this.wake(),
    () => this.nextFrame(),
  );
  /** The frame the parts are placed on next, and until when they are placed on every one. */
  private frame = 0;
  private awakeUntil = 0;
  private glance = 0;
  /** Whether something waits to be drawn until a button is let go. */
  private stale = false;

  constructor(
    private readonly editor: Editor,
    private readonly host: Host,
  ) {
    this.tips = new Tips(host.root, (name) => editor.explain(name));
    // An element the editor made is its own to name. One of the page's is, once React has it.
    const mayName = (element: Element): boolean => !!cloneOf(element) || editor.session.hydration.settledFor(element);
    const dress = dresser(css);
    dress(host.root);
    this.pins = new Pins(host.el, mayName, (root) => {
      dress(root);
      this.tips.watch(root);
    });
    document.head.append(h('style', { [STYLE_ATTR]: true }, pageCss));
    host.moved = () => this.pins.retry();
    host.released = () => this.stale && this.render();
  }

  /** Draws what changed and puts everything in its place. */
  render(): void {
    // A button that is replaced while it is held gets no click: what changed is drawn when it is let go.
    this.stale = this.host.pressed || !!this.hold;
    if (!this.stale) {
      for (const part of this.parts) part.update?.();
      // At once, not a frame later: what was just drawn would show where it stood before.
      if (this.place()) this.wake();
      this.tips.update();
    }
    this.nextFrame();
  }

  /** Places the parts on every frame, until nothing on the page has moved for a moment. */
  wake(): void {
    this.awakeUntil = performance.now() + MOMENT_MS;
    this.nextFrame();
  }

  private nextFrame(): void {
    window.clearTimeout(this.glance);
    this.frame ||= requestAnimationFrame(() => this.tick());
  }

  private tick(): void {
    this.frame = 0;
    if (this.place()) this.wake();
    const { on, open } = this.editor;
    // With no pin on the page and no mode on, nothing the page does matters here.
    const follows = open && (on || this.pins.held);
    this.movement.listen(follows);
    if ((open && performance.now() < this.awakeUntil) || (follows && this.pins.animated)) this.nextFrame();
    else if (follows) this.glance = window.setTimeout(() => this.nextFrame(), GLANCE_MS);
  }

  /** Puts everything the editor draws where it belongs now. Returns whether anything it is attached to has moved. */
  place(): boolean {
    if (this.hold) {
      this.hold.place();
      return false;
    }
    for (const part of this.parts) part.place?.();
    return this.pins.sweep();
  }
}
