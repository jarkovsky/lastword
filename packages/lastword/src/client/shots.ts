import type { Edit, Look } from '../shared/protocol.js';
import type { HubClient } from './api.js';
import { VEILED_ATTR, cloneOf, inUi } from './dom.js';
import { takeLook } from './look.js';

/**
 * Takes the picture of each version of a note that an agent builds, once the page shows it. The hub says which
 * version the code holds now. The page waits until it has been still for a moment, so that the new code has
 * arrived and been drawn, and pictures the note's element. A picture that looks exactly as the element did
 * before the note, or as the version before this one, is not taken at once, since the new code may still be on
 * its way: only when it still looks so after a while is it taken, and one that looks as before is said to look
 * the same. An element that is not found is said to be so, and the hub goes on without a picture.
 */

/** How long the page must have been still before a version is pictured. */
const STILL_MS = 500;
/** How long a version that looks as the element did before is given to change. */
const SAME_MS = 6000;
/** How long the page looks for the note's element. */
const MISSING_MS = 8000;
const TICK_MS = 150;

/** Whether a change of the page is the page's own: not of the editor, its copies, or an attribute it sets. */
function pagesOwn(record: MutationRecord): boolean {
  if (inUi(record.target) || cloneOf(record.target)) return false;
  if (record.type === 'attributes') return !record.attributeName?.startsWith('data-lw');
  // The editor's own element being put in place is not a change of the page.
  return !(record.type === 'childList' && [...record.addedNodes, ...record.removedNodes].every((node) => inUi(node)));
}

/** A picture of an element as the page draws it, without the veil the editor lays on it while it shows another picture there. */
function pictureOf(element: HTMLElement): Look | null {
  const veiled = element.hasAttribute(VEILED_ATTR);
  if (veiled) element.removeAttribute(VEILED_ATTR);
  try {
    return takeLook(element);
  } catch {
    return null;
  } finally {
    if (veiled) element.setAttribute(VEILED_ATTR, '');
  }
}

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

  /**
   * @param find The note's element as the page shows it now.
   * @param before How the element looked when the note was sent, once the hub has said.
   * @param edit The note as it stands now.
   */
  constructor(
    private readonly api: HubClient,
    private readonly find: (edit: Edit) => HTMLElement | null,
    private readonly before: (edit: Edit) => Look | null,
    private readonly edit: (id: string) => Edit | undefined,
  ) {}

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
    this.before(wanted);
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
    const edit = current && this.edit(current.id);
    if (!current || edit?.versions?.waiting !== current.number) return;
    const now = performance.now();
    const waited = now - current.since;
    // A page that never holds still, with a clock on it, is pictured as it is once it has been given the time.
    if (now - this.stillSince < STILL_MS && waited < SAME_MS) return this.later();
    // Taken again only once the page has changed since: the same page gives the same picture.
    if (!current.taken || current.taken.at < this.stillSince) {
      const element = this.find(edit);
      current.taken = { look: element ? pictureOf(element) : null, at: now };
    }
    const look = current.taken.look;
    if (!look) return waited < MISSING_MS ? this.later() : this.tell(current, {});
    // How it was before is asked for when the version is first waited for, and may still be on its way.
    const before = this.before(edit)?.mark;
    const same = before === look.mark;
    if ((!before || same || this.last.get(current.id) === look.mark) && waited < SAME_MS) return this.later();
    this.tell(current, same ? { same: true } : { look });
  }

  private tell(current: NonNullable<Shots['current']>, seen: { look?: Look; same?: boolean }): void {
    if (seen.look) this.last.set(current.id, seen.look.mark);
    // Another tab may have told the hub first; then this answer is turned down, and that is all.
    void this.api.seeVersion(current.id, current.number, seen).catch(() => undefined);
  }
}
