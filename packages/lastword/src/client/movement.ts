import { inUi } from './dom.js';

/** What can move something on the page and changes nothing in its markup. */
const EVENTS = ['scroll', 'resize', 'load', 'loadedmetadata', 'input', 'toggle', 'focusin', 'focusout', 'pointerover', 'pointerdown', 'pointerup', 'transitionstart', 'transitionend', 'animationstart', 'animationend'];

/** Hears whatever may move something on the page, or put a layer over it. */
export class Movement {
  private listening: AbortController | null = null;
  private readonly changes = new MutationObserver((records) => records.some(ofThePage) && this.changed());

  /**
   * @param moved Something may move, and go on moving.
   * @param changed The markup is not what it was. What goes on moving after that is heard by itself.
   */
  constructor(
    private readonly moved: () => void,
    private readonly changed: () => void,
  ) {}

  listen(on: boolean): void {
    if (on === !!this.listening) return;
    this.listening?.abort();
    this.listening = null;
    this.changes.disconnect();
    if (!on) return;
    this.listening = new AbortController();
    const heard = { capture: true, passive: true, signal: this.listening.signal };
    for (const type of EVENTS) window.addEventListener(type, this.moved, heard);
    document.fonts.addEventListener('loadingdone', this.moved, heard);
    this.changes.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true });
  }
}

/** The editor moves its own pins, and marks elements of the page with attributes of its own. */
const ofThePage = ({ target, attributeName }: MutationRecord): boolean => !inUi(target) && !attributeName?.startsWith('data-lw-');
