import { type Edit, type Versions, inRound } from '../shared/protocol.js';
import type { BackReason, Refusal } from '../shared/why.js';
import { type Edits, type InRound, listOf } from './edits.js';
import type { Ledger, VersionKept } from './ledger.js';
import { planSwap, standing } from './restore.js';

/** A note's versions with none of them in the code. */
export const OUT_OF_CODE = { live: undefined, liveIn: undefined, refused: undefined } as const satisfies Partial<Versions>;

type Why = { why: Refusal<BackReason> };

/**
 * The one version of a note that the code holds, for the person to look at and use on the page. Flipping to another
 * swaps the two in one write. It comes out when its page leaves or the hub stops.
 */
export class Trial {
  /** How long the page that shows a version may be gone before the version comes out: a page that is loaded again is back sooner. */
  goneMs = 8_000;
  /** The page that shows each note's version, and the wait for it to come back once it is gone. */
  private readonly watched = new Map<string, { tab: string; page: string; timer?: NodeJS.Timeout }>();
  /** How many streams each tab holds open. */
  private readonly tabs = new Map<string, number>();

  constructor(
    private readonly edits: Edits,
    private readonly ledger: Ledger,
  ) {
    edits.on('drop', ({ id }) => this.endWatch(id));
  }

  /**
   * Puts version `number` of a note in the code, in place of the one that is there; 0 puts the code back as it was.
   * `tab` and `page` say who looks at it. Returns the note, which says what came of it, or null when it has no such version.
   */
  show(id: string, number: number, tab: string, page: string): Edit | null {
    const edit = this.edits.get(id);
    // Versions can be looked at while more are being said: the agent that says them writes nothing.
    if (!edit || !inRound(edit) || !(edit.status === 'landed' || (edit.status === 'working' && edit.versions.turn === 'make'))) return null;
    const { versions } = edit;
    if (number && versions.live === number) {
      this.watch(edit, tab, page);
      return edit;
    }
    // A tab that lost the version to another one a moment ago does not take it out there.
    if (!number && tab && versions.liveIn && versions.liveIn !== tab) return edit;
    if (number ? !versions.list[number - 1] || versions.list[number - 1].notKept : !versions.live) {
      if (number) return null;
      if (versions.refused) this.refuse(edit, undefined, true);
      return edit;
    }
    this.swap(edit, number, tab, page);
    return edit;
  }

  /** Takes the version the code holds out and puts `number` in, 0 being none, in one write. Says whether the code holds `number` now. */
  private swap(edit: InRound, number: number, tab = '', page = ''): boolean {
    const { id, versions } = edit;
    const was = versions.live;
    const out = was ? this.ledger.usable(id, was) : undefined;
    if (out && 'why' in out) return this.stuck(edit, was!, out.why);
    let into = number ? this.ready(id, number) : undefined;
    if (into && 'why' in into) return this.refuse(edit, into.why, true);
    if (!was) this.saying(edit, number, tab);
    const plan = planSwap(out?.wrote, into?.wrote);
    let done = this.ledger.write(plan, edit);
    if (!done.ok) {
      const { why } = done;
      // A file of the version in the code is not as the hub wrote it: nothing is certain any more.
      const underneath = !('why' in plan) && out?.wrote.files.some(({ file }) => file === why.file);
      if (was && (!into || underneath)) return this.stuck(edit, was, why);
      // The code has changed since the version was made. It is made again from what it changes, if that still fits.
      if (was && !this.swap(edit, 0)) return false;
      into = this.ledger.remade(id, number);
      if ('why' in into) {
        versions.list[number - 1].notKept = into.why;
        return this.refuse(edit, into.why);
      }
      this.saying(edit, number, tab);
      done = this.ledger.write(planSwap(undefined, into.wrote), edit);
      if (!done.ok) return this.refuse(edit, done.why);
    }

    Object.assign(versions, into ? { live: number, liveIn: tab || undefined, refused: undefined } : OUT_OF_CODE);
    if (into) {
      this.ledger.versionIn(id, into);
      this.watch(edit, tab, page);
    } else {
      this.ledger.versionOut(id);
      this.endWatch(id);
    }
    edit.updatedAt = Date.now();
    this.edits.save();
    this.edits.changed();
    return true;
  }

  /** Said on disk before the code changes: a hub killed a moment later finds a version in the code and takes it out. */
  private saying(edit: InRound, number: number, tab: string): void {
    Object.assign(edit.versions, { live: number, liveIn: tab || undefined, refused: undefined });
    this.edits.save();
  }

  /** The record of a version that can be put in now, or why not. While an agent is at work in the code, it could change the same files. */
  ready(id: string, number: number): VersionKept | Why {
    const kept = this.ledger.usable(id, number);
    const atWork = this.edits.all().some((edit) => edit.status === 'working' && edit.versions?.turn !== 'make');
    return 'why' in kept || !atWork ? kept : { why: { code: 'agent-at-work' } };
  }

  /** Takes the version the code holds out again, and says whether it is out. When that is not certain, nothing is written. */
  takeOutLive(edit: InRound): boolean {
    const number = edit.versions.live;
    if (!number) return true;
    const out = this.swap(edit, 0);
    if (out) this.edits.log('done', `Took version ${number} out of the code: it is as before the note.`);
    return out;
  }

  /** A version was not put in. The code holds what it held: with `kept`, the version that was there, or else none. */
  private refuse(edit: InRound, why: Refusal<BackReason> | undefined, kept = false): false {
    if (!kept) {
      this.endWatch(edit.id);
      Object.assign(edit.versions, OUT_OF_CODE);
    }
    edit.versions.refused = why;
    this.edits.save();
    this.edits.changed();
    return false;
  }

  /** A version is in the code, and the hub could not take it out: an agent does when the person asks. */
  private stuck(edit: InRound, number: number, why: Refusal<BackReason>): false {
    this.endWatch(edit.id);
    Object.assign(edit.versions, { live: number, liveIn: undefined, refused: why });
    Object.assign(edit, { status: 'failed', result: `Version ${number} is still in the code.`, updatedAt: Date.now() } satisfies Partial<Edit>);
    this.edits.log('failed', `Version ${number} is still in the code: Last Word was not certain it could take it out.`);
    this.edits.save();
    this.edits.changed();
    return false;
  }

  /**
   * A hub that was killed may have left a version in the code, in the middle of a swap too. Whichever version the
   * files hold whole is taken out. Files that hold none of them whole are left alone, and the note says which.
   */
  leftLive(edit: InRound): void {
    const { versions } = edit;
    const said = versions.live!;
    const stands = versions.list.map((_, index) => {
      const wrote = this.ledger.version(edit.id, index + 1)?.wrote;
      return wrote && !wrote.incomplete ? standing(this.edits.root, wrote) : null;
    });
    const held = stands.findIndex((where) => where?.at === 'after') + 1;
    const where = stands[said - 1];
    if (held) {
      versions.live = held;
      if (this.swap(edit, 0)) this.edits.log('done', `Version ${held} was still in the code when the dev server stopped. It was taken out.`);
    } else if (where?.at === 'before') Object.assign(versions, OUT_OF_CODE);
    else this.stuck(edit, said, { code: 'changed-since', ...(where?.at === 'neither' ? { file: where.file } : {}) });
    this.edits.save();
    this.edits.changed();
  }

  /** Which files the version in the code changed, for the person. */
  filesOf(edit: InRound): string {
    const kept = edit.versions.live ? this.ledger.version(edit.id, edit.versions.live) : null;
    return kept ? listOf(kept.wrote.files.map((one) => one.file)) : '';
  }

  // ---- The page that shows it ----

  private watch(edit: InRound, tab: string, page: string): void {
    this.endWatch(edit.id);
    edit.versions.liveIn = tab || undefined;
    this.watched.set(edit.id, { tab, page });
    if (!this.tabs.has(tab)) this.pageGone(edit.id);
  }

  endWatch(id: string): void {
    clearTimeout(this.watched.get(id)?.timer);
    this.watched.delete(id);
  }

  private pageGone(id: string): void {
    const trial = this.watched.get(id);
    if (!trial) return;
    trial.timer ??= setTimeout(() => {
      const edit = this.edits.get(id);
      if (edit && inRound(edit)) this.takeOutLive(edit);
    }, this.goneMs).unref();
  }

  /** A page in `tab` opened or closed its stream. */
  pageLinked(open: boolean, tab: string, page: string): void {
    const streams = (this.tabs.get(tab) ?? 0) + (open ? 1 : -1);
    if (streams > 0) this.tabs.set(tab, streams);
    else this.tabs.delete(tab);
    for (const [id, trial] of [...this.watched]) {
      const edit = this.edits.get(id);
      if (trial.tab !== tab || !edit || !inRound(edit)) continue;
      if (open && page !== trial.page) this.takeOutLive(edit);
      else if (open) {
        clearTimeout(trial.timer);
        trial.timer = undefined;
      } else if (streams <= 0) this.pageGone(id);
    }
  }

  /** The hub stops: a version in the code is taken out. */
  close(): void {
    for (const edit of this.edits.all()) if (inRound(edit) && edit.versions.live && edit.status !== 'failed') this.takeOutLive(edit);
    for (const id of [...this.watched.keys()]) this.endWatch(id);
  }
}
