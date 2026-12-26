import type { Edit, Look } from '../shared/protocol.js';
import { VEILED_ATTR, pagesOwn } from './dom.js';
import { takeLook } from './look.js';
import type { Session } from './session.js';

/** How long the page must have been still before a version is pictured. */
const STILL_MS = 500;
/** How long a version that looks as the element did before is given to change. */
const SAME_MS = 6000;
/** How long the page looks for the note's element. */
const MISSING_MS = 8000;
const TICK_MS = 150;

/** A picture of an element as the page draws it, without the veil the editor lays on it while it shows another picture there. */
function pictureOf(element: HTMLElement): Look | null {
  const veiled = element.hasAttribute(VEILED_ATTR);
  if (veiled) element.removeAttribute(VEILED_ATTR);
  const look = takeLook(element);
  if (veiled) element.setAttribute(VEILED_ATTR, '');
  return look;
}

/**
 * Takes the picture of each version of a note that an agent builds, once the page has been still for a moment. One that looks
 * as the element did before is taken for new only after a while: until then its code may still be on the way.
 */
export class Shots {
  /** The version being pictured: its note and number, since when, and the picture last taken of it. */
  private current: { id: string; number: number; since: number; taken?: { look: Look | null; at: number } } | null = null;
  private stillSince = 0;
  private timer = 0;
  /** Hears the page change, while a version waits for its picture. */
  private readonly changes = new MutationObserver((records) => {
    if (records.some(pagesOwn)) this.stillSince = performance.now();
  });
  /** How the version last pictured here looked, by note. */
  private last = new Map<string, string>();

  constructor(private readonly session: Session) {}

  /** Looks for a version of a note made on this page that waits for its picture. Called whenever the state changes. */
  update(edits: Edit[]): void {
    const wanted = edits.find((edit) => edit.status === 'working' && edit.versions?.waiting);
    const number = wanted?.versions?.waiting;
    if (!wanted || !number) {
      this.current = null;
      window.clearTimeout(this.timer);
      this.changes.disconnect();
      return;
    }
    if (this.current?.id === wanted.id && this.current.number === number) return;
    // Asked for now, so that it is there to compare with.
    this.session.looks.of(wanted);
    const now = performance.now();
    this.current = { id: wanted.id, number, since: now };
    // The page may have changed just before: it is still only once nothing has changed for a while from now.
    this.stillSince = now;
    this.changes.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true });
    this.later();
  }

  private later(): void {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.look(), TICK_MS);
  }

  private look(): void {
    const current = this.current;
    const edit = current && this.session.edits.get(current.id);
    if (!current || edit?.versions?.waiting !== current.number) return;
    const now = performance.now();
    const waited = now - current.since;
    // A page that never holds still, with a clock on it, is pictured as it is once it has been given the time.
    if (now - this.stillSince < STILL_MS && waited < SAME_MS) return this.later();
    // Taken again only once the page has changed since: the same page gives the same picture.
    if (!current.taken || current.taken.at < this.stillSince) {
      const element = this.session.finder.blockOf(edit);
      current.taken = { look: element ? pictureOf(element) : null, at: now };
    }
    const look = current.taken.look;
    if (!look) return waited < MISSING_MS ? this.later() : this.tell(current, {});
    // How it was before is asked for when the version is first waited for, and may still be on its way.
    const before = this.session.looks.of(edit)?.mark;
    const same = before === look.mark;
    if ((!before || same || this.last.get(current.id) === look.mark) && waited < SAME_MS) return this.later();
    this.tell(current, same ? { same: true } : { look });
  }

  private tell(current: NonNullable<Shots['current']>, seen: { look?: Look; same?: boolean }): void {
    if (seen.look) this.last.set(current.id, seen.look.mark);
    // Another tab may have told the hub first; then this answer is turned down, and that is all.
    void this.session.api.seeVersion(current.id, current.number, seen).catch(() => undefined);
  }
}
