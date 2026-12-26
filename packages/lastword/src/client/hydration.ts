import { STAMP_ATTR } from './dom.js';
import { hasFiber } from './react.js';
import type { Session } from './session.js';

/** After loading, how long React is given to hydrate what it hydrates at once. */
const SETTLE_MS = 1200;
/** After loading, how long until an element React has still not claimed is taken never to be claimed. */
const PATIENT_MS = 6000;
/** How soon an element that was not hydrated yet is looked at again. */
const AGAIN_MS = 150;
/** How many elements are looked at to tell whether React renders the page. */
const SAMPLE = 200;

/** Which elements the editor may change yet: markup that changes before React has hydrated it makes React build the page again. */
export class Hydration {
  /** The page has loaded and had a moment: what React was going to hydrate at once, it has. */
  private settled = false;
  /** Long enough after loading that an element React has still not claimed is not going to be. */
  private patient = false;
  private reactSeen = false;

  constructor(private readonly session: Session) {
    const loaded = (): void => {
      // The editor may come long after the page.
      const [page] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
      const ago = performance.now() - (page?.loadEventStart || performance.now());
      window.setTimeout(() => {
        this.settled = true;
        session.pageChanged();
      }, SETTLE_MS - ago);
      window.setTimeout(() => {
        this.patient = true;
        session.pageChanged();
      }, PATIENT_MS - ago);
    };
    if (document.readyState === 'complete') loaded();
    else window.addEventListener('load', loaded, { once: true });
  }

  /** Whether an element is free: React has claimed it, or never will, as markup it did not render. */
  settledFor(element: Element | null): boolean {
    if (!element) return false;
    if (hasFiber(element)) return true;
    const free = this.patient || (this.settled && !(element.closest(`[${STAMP_ATTR}]`) && this.reactRuns()));
    if (!free) this.session.later(AGAIN_MS);
    return free;
  }

  /** Whether React renders this page: some element written in JSX carries a fiber. */
  private reactRuns(): boolean {
    this.reactSeen ||= [...document.querySelectorAll(`[${STAMP_ATTR}]`)].slice(0, SAMPLE).some(hasFiber);
    return this.reactSeen;
  }
}
