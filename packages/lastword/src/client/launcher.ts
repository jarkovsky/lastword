import { ALT, glyph, h, solid } from './build.js';
import { Drawn } from './drawn.js';
import type { Editor } from './editor.js';
import type { Part } from './stage.js';
import { agentStatus, tally } from './status.js';

/** The button's size, and how far it stands from the edges of the window. */
const SIZE = 34;
const MARGIN = 14;
/** The largest thing held to the window that may be a button of another tool. */
const LARGEST_BUTTON = 160;
/** How often what else floats in the button's place is looked at: such things come when they are ready. */
const LOOK_AGAIN_MS = 1500;

/** All that is left of the editor while it is hidden: a round button that brings it back, and says how the work stands. */
export class Launcher implements Part {
  readonly el = h('button', { class: 'launcher', type: 'button', onclick: () => this.editor.setOpen(true) });
  private readonly drawn = new Drawn();
  /** Where it was last put. */
  private at = '';

  constructor(private readonly editor: Editor) {
    window.setInterval(() => this.stepAside(), LOOK_AGAIN_MS);
  }

  update(): void {
    const { session, open, clips } = this.editor;
    const { pending, sent, moving, bad, toPick, decide } = tally(session.state);
    const waiting = pending + decide + toPick;
    const busy = agentStatus(session.state, session.edits.online).state === 'busy' || sent + moving > 0;
    const hidden = open || clips.recorder.on;
    if (!this.drawn.changed('button', hidden, waiting, bad, busy)) return;
    this.el.className = `launcher ${hidden ? '' : 'on'} ${bad ? 'bad' : ''}`;
    this.stepAside();
    const says = bad ? `${bad} ${bad === 1 ? 'change' : 'changes'} could not be done` : busy ? 'The agent is working' : waiting ? `${waiting} waiting for you` : '';
    const label = `Show Last Word (${ALT}L)${says ? `. ${says}` : ''}`;
    this.el.title = label;
    this.el.setAttribute('aria-label', label);
    const badge = bad ? '!' : waiting ? String(waiting) : '';
    this.el.replaceChildren(...solid([glyph('pencil'), busy && h('span', { class: 'ring' }), badge && h('span', { class: 'badge' }, badge)]));
  }

  /**
   * Puts the button where the agent's card is, so that calling the editor moves nothing across the window, and aside
   * from another tool's button there. While the page is recorded, the control that stops it stands there instead.
   */
  stepAside(): void {
    const { open, clips, agentCard, stage } = this.editor;
    if (open) return;
    const placed = clips.recorder.on ? clips.recorder.el : this.el;
    const spot = agentCard.spot.at();
    const fromRight = spot === 'right';
    let at = spot === 'middle' ? Math.round((document.documentElement.clientWidth - (placed.offsetWidth || SIZE)) / 2) : MARGIN;
    for (let tries = 0; tries < 3; tries++) {
      const x = fromRight ? window.innerWidth - at - SIZE / 2 : at + SIZE / 2;
      const other = floatingAt(x, window.innerHeight - MARGIN - SIZE / 2, stage.host);
      if (!other) break;
      at = Math.round(fromRight ? window.innerWidth - other.left + 8 : other.right + 8);
    }
    const place = `${placed.className} ${spot} ${at}`;
    if (place === this.at) return;
    this.at = place;
    placed.style.right = fromRight ? `${at}px` : 'auto';
    placed.style.left = fromRight ? '' : `${at}px`;
  }
}

/** The box of a small thing that is held to the window at a point, such as the button of another tool. */
function floatingAt(x: number, y: number, own: Element): DOMRect | null {
  let hit: Element | undefined = document.elementsFromPoint(x, y).find((element) => element !== own && !own.contains(element));
  // Tools often draw inside a shadow root: the ones that can be looked into are.
  for (let depth = 0; hit?.shadowRoot && depth < 4; depth++) {
    const inner = hit.shadowRoot.elementsFromPoint(x, y).find((element) => element !== hit && hit?.shadowRoot?.contains(element));
    if (!inner) break;
    hit = inner;
  }
  for (let at: Element | null = hit ?? null; at && at !== document.body && at !== document.documentElement; ) {
    if (getComputedStyle(at).position === 'fixed') {
      const rect = at.getBoundingClientRect();
      return rect.width > 0 && rect.width <= LARGEST_BUTTON && rect.height <= LARGEST_BUTTON ? rect : null;
    }
    const root = at.getRootNode();
    at = at.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
  }
  return null;
}
