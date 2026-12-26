import type { Edit } from '../shared/protocol.js';
import { cleanHtml, cloneOf, directTextNodes, inUi, normalize, withoutStamps, wordsOf } from './dom.js';
import type { Session } from './session.js';
import { gaveUp, inHand } from './status.js';
import { thisTab } from './storage.js';

/** How long the page is given to change by itself before the server is asked what it sends now. */
const FETCH_AFTER_MS = 2500;
/** The page is fetched from the server again at most this often while an edit waits to show. */
const FETCH_EVERY_MS = 3000;
/** How long the page is given to show a change that the code is said to hold. */
const SHOW_WITHIN_MS = 8000;
/** How long until a page that could not be loaded again, since the person was writing something, tries once more. */
const RELOAD_AGAIN_MS = 1000;
/** How long a text may keep showing an edit after the edit landed elsewhere on the page. */
const LANDED_GRACE_MS = 3000;

/** Statuses in which the page shows an edit only because it is written over it here. */
const SHOWN = new Set<Edit['status']>(['pending', 'sent', 'working', 'applied']);

/** Whether the code is said to hold an edit that this page has yet to show by itself. Words found in the code may be others like them. */
const unproven = (edit: Edit | undefined): boolean => !!edit && (edit.status === 'applied' || (edit.status === 'landed' && edit.confirmedBy === 'source'));

/** Whether this page shows an edit until it does so by itself. */
const isShown = (edit: Edit): boolean => SHOWN.has(edit.status) || unproven(edit);

/** Keeps the page showing every edit that is on its way, and tells the hub what the page shows by itself: the only proof that one landed. */
export class Proof {
  /** What the hub was last told the page shows for each edit, so that the same is not told twice. */
  private readonly told = new Map<string, string>();
  /** Since when each edit has been unproven. */
  private readonly since = new Map<string, number>();
  /** Edits that the page would show if it were loaded again: the server sends them already, or the page has their code. */
  private readonly behind = new Set<string>();
  /** False once the page could not be loaded again for want of a place to remember it. */
  private reloads = true;
  private fetching = false;
  private fetchedAt = 0;

  constructor(private readonly session: Session) {}

  update(): void {
    const { edits, overlay, typing } = this.session;
    const known = new Set(edits.state.edits.map((edit) => edit.id));
    for (const map of [this.told, this.since]) for (const id of map.keys()) if (!known.has(id)) map.delete(id);
    for (const edit of edits.state.edits) {
      if (!unproven(edit)) this.since.delete(edit.id);
      else if (!this.since.has(edit.id)) this.since.set(edit.id, Date.now());
      if (isWaiting(edit)) this.told.delete(edit.id);
    }
    if (typing.active || (this.behind.size && this.loadAgain())) return;
    overlay.keepOnly(known);
    const here = this.session.pageEdits();
    for (const edit of here) {
      if (edit.kind === 'text') this.updateText(edit);
      else if (edit.kind === 'block') this.updateBlock(edit);
    }
    const shown = here.filter((edit) => edit.kind === 'text' && isShown(edit));
    void this.session.mirrors.look(shown).then((found) => found && this.session.refresh());
  }

  private updateText(edit: Edit): void {
    const { finder, hydration, overlay } = this.session;
    if (gaveUp(edit)) return overlay.release(edit.id, true);
    if (!isShown(edit)) return this.letGo(edit);
    const nodes = finder.locate(edit);
    overlay.keepOn(edit.id, nodes);
    const shown = overlay.show(edit, nodes);
    if (isWaiting(edit)) return;
    const after = normalize(edit.after);
    for (const node of nodes) if (!overlay.editOn(node) && normalize(node.data) === after) this.report(edit.id, node.data);
    // Neither wording is on the page, but the element the text was retyped in is: it reads some other way.
    const other = nodes.length ? null : finder.elementOf(edit);
    if ((!shown && !(other && hydration.settledFor(other))) || !this.overdue(edit)) return;
    overlay.release(edit.id, true);
    this.report(edit.id, other ? normalize(overlay.wordsOf(other)) : edit.before, { again: true });
  }

  /** An edit that landed: texts the framework has not written again still show it by hand, for a moment longer. */
  private letGo(edit: Edit): void {
    const { overlay } = this.session;
    if (edit.confirmedBy !== 'page' || !overlay.textsOf(edit.id).length) return;
    const left = LANDED_GRACE_MS - (Date.now() - edit.updatedAt);
    if (left <= 0) overlay.release(edit.id, true);
    else this.session.later(left);
  }

  private updateBlock(edit: Edit): void {
    const { finder, hydration, overlay } = this.session;
    const preview = overlay.previews.get(edit.id);
    const kept = preview?.block.isConnected ? preview.block : null;
    const block = SHOWN.has(edit.status) ? (kept ? finder.follow(edit, kept) : finder.blockOf(edit)) : null;
    if (!block) return overlay.release(edit.id, false);
    // What the block reads tells something only once the code is said to change. Reading its markup is slow.
    const held = inHand(edit);
    const words = held ? normalize(overlay.wordsOf(block)) : '';
    const changed = held && withoutStamps(overlay.htmlOf(block)) !== withoutStamps(edit.beforeHtml ?? '');
    if (changed && words === normalize(edit.after)) {
      overlay.release(edit.id, false);
      this.report(edit.id, words, { again: true });
      return;
    }
    if (!preview?.clone.isConnected || preview.block !== block) {
      overlay.release(edit.id, false);
      if (!hydration.settledFor(block)) return;
      overlay.cover(edit, block);
    }
    if (!this.overdue(edit)) return;
    overlay.release(edit.id, false);
    // The same words do not mean the edit is there: it may have changed only the formatting.
    this.report(edit.id, words, { again: true, unchanged: !changed });
  }

  /** Tells the hub what the page really shows for an edit: once per distinct answer, unless it is to hear it `again`. */
  report(id: string, shows: string, { again = false, unchanged = false } = {}): void {
    const edit = this.session.edits.get(id);
    if (!edit || isWaiting(edit)) return;
    const answer = `${edit.status}:${unchanged}:${shows}`;
    if (!again && this.told.get(id) === answer) return;
    this.told.set(id, answer);
    void this.session.api.observe(id, shows, unchanged).catch(() => undefined);
  }

  /** Whether the code has been said to hold an edit for so long that the page should show it. */
  private overdue(edit: Edit): boolean {
    // Known to be on the server, it waits for the page to be loaded again.
    if (!unproven(edit) || this.behind.has(edit.id)) return false;
    const { code } = this.session;
    if (code.shows(edit.code)) {
      if (!code.sure(edit.code)) return false;
      if (code.loadedWith(edit.code) || !this.reloads || reloadedFor().has(edit.id)) return true;
      // The page has the code and does not show it: a framework keeps the state of the app over an update, and that can hold the
      // old words. A page that is loaded again holds nothing old.
      this.behind.add(edit.id);
      this.session.later(0);
      return false;
    }
    // It is known not to, yet: it is brought up to date, and nothing is said of the edit before.
    if (code.bring(edit.code)) return false;
    const waited = Date.now() - (this.since.get(edit.id) ?? Date.now());
    if (waited < FETCH_AFTER_MS) {
      this.session.later(FETCH_AFTER_MS - waited);
      return false;
    }
    // Some pages read their content only when they are asked for: before this one is believed, look at what the server sends.
    if (Date.now() - this.fetchedAt >= FETCH_EVERY_MS) void this.fetchPage();
    if (waited < SHOW_WITHIN_MS) {
      this.session.later(SHOW_WITHIN_MS - waited);
      return false;
    }
    return !this.fetching;
  }

  /** Asks the server for this page again and notes which edits it already holds. */
  private async fetchPage(): Promise<void> {
    if (this.fetching) return;
    this.fetching = true;
    const response = await fetch(location.href, { headers: { accept: 'text/html' }, cache: 'no-store' }).catch(() => null);
    if (response?.ok && response.headers.get('content-type')?.includes('text/html')) {
      const fresh = new DOMParser().parseFromString(await response.text().catch(() => ''), 'text/html');
      const reloaded = reloadedFor();
      for (const edit of this.session.pageEdits()) {
        if (unproven(edit) && !reloaded.has(edit.id) && this.serverShows(edit, fresh)) this.behind.add(edit.id);
      }
    }
    this.fetching = false;
    this.fetchedAt = Date.now();
    this.session.refresh();
  }

  /** Whether the page the server sends now shows an edit in more places than this one, as the framework rendered it. */
  private serverShows(edit: Edit, fresh: Document): boolean {
    if (edit.kind === 'note') return false;
    const { overlay } = this.session;
    const elementsIn = (page: Document): HTMLElement[] =>
      [...page.querySelectorAll<HTMLElement>(CSS.escape(edit.target.tag))].filter((element) => !inUi(element) && !cloneOf(element));
    const there = elementsIn(fresh);
    const here = elementsIn(document);
    const after = normalize(edit.after);
    if (edit.kind === 'text') {
      const reads = (element: Element, read: (node: Text) => string): boolean => directTextNodes(element).some((node) => normalize(read(node)) === after);
      return there.filter((element) => reads(element, (node) => node.data)).length > here.filter((element) => reads(element, (node) => overlay.truthOf(node))).length;
    }
    const showing = there.filter((element) => normalize(wordsOf(element)) === after);
    // When only the formatting changed, the words are the same and the markup is not.
    if (normalize(edit.before) === after) return showing.some((element) => withoutStamps(cleanHtml(element)) !== withoutStamps(edit.beforeHtml ?? ''));
    return showing.length > here.filter((element) => normalize(overlay.wordsOf(element)) === after).length;
  }

  /** Loads the page again, once for each edit, because the server has what this page does not show. */
  private loadAgain(): boolean {
    const reloaded = reloadedFor();
    const waiting = [...this.behind].filter((id) => !reloaded.has(id) && unproven(this.session.edits.get(id)));
    if (waiting.length && !this.session.hooks.mayReload()) {
      this.session.later(RELOAD_AGAIN_MS);
      return false;
    }
    this.behind.clear();
    if (!waiting.length) return false;
    // Every edit that is waiting on this page is covered by the one reload.
    for (const edit of this.session.pageEdits()) if (unproven(edit)) reloaded.add(edit.id);
    // Not remembered, a reload could repeat for ever: the page is left as it is.
    this.reloads = thisTab.remember('reloaded', [...reloaded].slice(-200).join(' '));
    if (!this.reloads) return false;
    location.reload();
    return true;
  }
}

/** Whether nobody has taken an edit yet, so that nothing the page shows can say anything of it. */
const isWaiting = (edit: Edit): boolean => edit.status === 'pending' || edit.status === 'sent';

/** The edits this tab has already loaded the page again for: it happens once for each. */
const reloadedFor = (): Set<string> => new Set((thisTab.recall('reloaded') ?? '').split(' '));
