import { CODE_EVENT, type CodeState, type PageCode } from '../shared/protocol.js';
import type { Session } from './session.js';
import { thisTab } from './storage.js';

declare global {
  interface Window {
    __lastWordCode?: PageCode;
  }
}

/** How long a framework is given to draw the code a page has just taken. */
const DRAWN_MS = 250;
/**
 * How long after that until it is said that the page does not show a change. What it does show is believed at once. That it
 * shows nothing new may only mean that the computer is busy, or that the app is still reading its data.
 */
const SURE_MS = 2000;
/** How long a page is given to take a write its dev server took, before the dev server is asked to send it once more. */
const AGAIN_MS = 600;
/** How long after that until the page is loaded again. */
const RELOAD_MS = 1500;
/** How long until a page that could not be loaded again, since the person was writing something, tries once more. */
const RELOAD_AGAIN_MS = 1000;
/** How long a dev server is given to take a write. After that nothing is known of the write, as without a dev server that listens. */
const TAKEN_MS = 4000;
/** How long a page is given to take a write when nothing tells that it has, as under Turbopack. */
export const UNTOLD_MS = 1500;
/** How long the next version waits, at most, for the page to have the one before. */
const ARRIVES_MS = 1000;

/**
 * What this page has of the code that the hub knows was written. The hub numbers its writes and tells the dev server
 * of each. The dev server says when it took one, and tells the page which write an update is. So the page knows that
 * it runs the code of a write, and nothing has to be waited out.
 */
export class Code {
  private state: CodeState | undefined;
  /** When, at the latest, the dev server took the last write it took, on the page's clock. Before 0, the page was loaded after it. */
  private takenAt = Infinity;
  /** When the page was first seen to have each write, and when each was first waited for. */
  private readonly since = new Map<number, number>();
  private readonly wanted = new Map<number, number>();
  /** The writes that were asked for once more. */
  private readonly asked = new Set<number>();
  /** Whether what the page missed was asked for once more since it last had everything. */
  private askedAll = false;
  /** When the dev server last said that the code does not compile, by `performance.now()`. */
  brokenAt = 0;
  /** Looks again whether a write that is waited for has arrived. */
  private readonly waiting = new Set<() => void>();

  constructor(private readonly session: Session) {
    window.addEventListener(CODE_EVENT, () => {
      if (this.broken) this.brokenAt = performance.now();
      this.heard();
      session.later(0);
    });
    document.addEventListener('visibilitychange', () => session.later(0));
    window.addEventListener('focus', () => this.look());
  }

  receive(state: CodeState | undefined): void {
    const before = this.state;
    this.state = state;
    if (!state) return;
    if (before?.run !== state.run) for (const kept of [this.since, this.wanted, this.asked]) kept.clear();
    // The hub's clock may not be the page's: it says how long ago, which is at least how long ago it is here.
    const at = performance.now() - state.ago;
    this.takenAt = before?.run === state.run && before.taken === state.taken ? Math.min(this.takenAt, at) : at;
    if (!before) this.look();
    this.heard();
  }

  private heard(): void {
    for (const look of this.waiting) look();
  }

  /**
   * Waits until the page has write `number`, or its dev server where the page is not told of updates. Not for long: the
   * write may not compile, or be missed. Without a dev server that listens there is nothing to wait for.
   */
  arrived(number: number | undefined): Promise<void> {
    const there = (): boolean => !number || !this.state?.by || this.has(number) || !!this.broken || (!this.told && this.state.taken >= number);
    if (there()) return Promise.resolve();
    return new Promise((resolve) => {
      const end = (): void => {
        clearTimeout(late);
        this.waiting.delete(look);
        resolve();
      };
      const look = (): void => void (there() && end());
      const late = setTimeout(end, ARRIVES_MS);
      this.waiting.add(look);
    });
  }

  /** The person came to the page, maybe from saving a file. Vite's page has it look itself (`src/vite.ts`), and Turbopack takes no word. */
  private look(): void {
    if (this.state?.by === 'webpack') void this.session.api.lookAtFiles().catch(() => undefined);
  }

  /** Whether a dev server hears of each write and this page of each update: then what the page has is known, not guessed. */
  get told(): boolean {
    return !!this.state?.by && !!window.__lastWordCode;
  }

  /** The code does not compile now, so the page runs what it had: what the dev server said of it. */
  get broken(): string | undefined {
    return window.__lastWordCode?.broken;
  }

  /** The last write there is. */
  get written(): number | undefined {
    return this.state?.written;
  }

  /** Whether the page has write `number`: nothing it runs is older. */
  has(number: number | undefined): boolean {
    const { state } = this;
    if (!state || !number || number > state.written) return false;
    const page = window.__lastWordCode;
    const loadedAfter = state.taken >= number && this.takenAt < 0;
    if (!loadedAfter && !(page && page.run === state.run && page.has >= number)) return false;
    if (!this.since.has(number)) this.since.set(number, loadedAfter ? 0 : performance.now());
    return true;
  }

  /** Whether the page may still run code from before the last write. */
  get behind(): boolean {
    const { state } = this;
    if (!state?.written || this.has(state.written)) return false;
    if (this.told) return true;
    // Nothing tells when the page has it: it is given the time that takes.
    const left = this.takenAt + UNTOLD_MS - performance.now();
    if (left > 0) this.session.later(left);
    return left > 0;
  }

  /** Whether what the page shows is what write `number` made: the page has it, and the framework had the time to draw it. */
  shows(number: number | undefined): boolean {
    const left = this.drawnAt(number) - performance.now();
    if (left > 0 && left < Infinity) this.session.later(left);
    return left <= 0;
  }

  /** From when on, by `performance.now()`, the page shows what write `number` made. Never, while it does not have it. */
  drawnAt(number: number | undefined): number {
    if (!this.has(number) || this.broken) return Infinity;
    const since = this.since.get(number!)!;
    // A page that was loaded with the write drew it as it loaded.
    return since ? since + DRAWN_MS : 0;
  }

  /** Whether the page has had write `number` for so long that what it does not show by now is not there to be seen. */
  sure(number: number | undefined): boolean {
    if (!this.shows(number)) return false;
    // Of a page that was loaded with the write, the time runs from its load.
    const left = this.since.get(number!)! + SURE_MS - performance.now();
    if (left > 0) this.session.later(left);
    return left <= 0;
  }

  /** Whether the page was loaded after the dev server took write `number`: then nothing in it is left from before. */
  loadedWith(number: number | undefined): boolean {
    return this.has(number) && this.since.get(number!) === 0;
  }

  /**
   * Something waits for the page to take write `number`. A page that did not take it is brought up to date by itself:
   * the write is told once more, and then the page is loaded again, when nothing the person has begun would be lost.
   * False when nothing is known of the write here: then only looking at the page, and time, can tell.
   */
  bring(number: number | undefined): boolean {
    const { state, session } = this;
    if (!this.told || !state || !number || number > state.written) return false;
    if (this.has(number) || this.broken) return true;
    const now = performance.now();
    if (state.taken < number) {
      // The dev server will say so, in a moment.
      if (!this.wanted.has(number)) this.wanted.set(number, now);
      const left = TAKEN_MS - (now - this.wanted.get(number)!);
      if (left > 0) session.later(left);
      return left > 0;
    }
    const waited = now - this.takenAt;
    if (!this.asked.has(number)) {
      if (waited < AGAIN_MS) session.later(AGAIN_MS - waited);
      else {
        this.asked.add(number);
        this.tellAgain();
        session.later(RELOAD_MS);
      }
      return true;
    }
    if (waited < RELOAD_MS) {
      session.later(RELOAD_MS - waited);
      return true;
    }
    return this.reload(number);
  }

  /**
   * Brings a page that is looked at up to date also when nothing waits for a write: an update that came while the page was
   * loading, or while it was cut off, is told once more. It is not loaded again for that.
   */
  keepUp(): void {
    const { state, session } = this;
    if (!this.told || !state?.taken || this.broken || document.hidden) return;
    if (this.has(state.taken)) {
      this.askedAll = false;
      return;
    }
    if (this.askedAll) return;
    const left = AGAIN_MS - (performance.now() - this.takenAt);
    if (left > 0) return session.later(left);
    this.tellAgain();
  }

  private tellAgain(): void {
    this.askedAll = true;
    void this.session.api.again(window.__lastWordCode!.has).catch(() => undefined);
  }

  /** Loads the page again for a write it did not take, once. */
  private reload(number: number): boolean {
    const mark = `${this.state!.run}:${number}`;
    // It was loaded again for this write, and still has it not: no third way is known.
    if (thisTab.recall('reloaded-code') === mark) return false;
    if (!this.session.hooks.mayReload()) {
      this.session.later(RELOAD_AGAIN_MS);
      return true;
    }
    if (!thisTab.remember('reloaded-code', mark)) return false;
    location.reload();
    return true;
  }
}
