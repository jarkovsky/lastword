import { type Edit, type Versions, inRound } from '../shared/protocol.js';
import type { BackReason, Refusal } from '../shared/why.js';
import { type Edits, type InRound, listOf } from './edits.js';
import type { Ledger, VersionKept } from './ledger.js';
import { planAgain, planBack, standing } from './restore.js';

/** How long the page that tries a version may be gone before the version comes out: a page that is loaded again is back sooner. */
export const TRIAL_GONE_MS = 8_000;
/** A note's versions with none of them in the code. */
export const OUT_OF_CODE = { live: undefined, liveIn: undefined, dirty: undefined, refused: undefined } as const satisfies Partial<Versions>;

/** One version in the code, for the person to try. It comes out when its page leaves or the hub stops. */
export class Trial {
  /** The page that tries each note's version, and the wait for it to come back once it is gone. */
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
   * Puts version `number` of a note in the code, taking out the one that is there; 0 only takes that out. `tab` and
   * `page` say who tries it. Returns the note, which says what came of it, or null when its versions are not ready.
   */
  try(id: string, number: number, tab: string, page: string): Edit | null {
    const edit = this.edits.get(id);
    if (!edit || !inRound(edit) || edit.status !== 'landed') return null;
    const { versions } = edit;
    if (number && versions.live === number) {
      this.watch(edit, tab, page);
      return edit;
    }
    // A tab that lost the version to another one a moment ago does not take it out there.
    if (!number && tab && versions.liveIn && versions.liveIn !== tab) return edit;
    if (versions.live && !this.takeOutLive(edit)) return edit;
    if (!number) {
      if (versions.refused && !versions.dirty) {
        versions.refused = undefined;
        this.edits.changed();
      }
      return edit;
    }
    if (versions.dirty || versions.list[number - 1]?.seen !== 'shown') return null;
    const kept = this.ready(id, number);
    if ('why' in kept) versions.refused = kept.why;
    else this.putIn(edit, number, kept, tab, page);
    this.edits.changed();
    return edit;
  }

  private putIn(edit: InRound, number: number, kept: VersionKept, tab: string, page: string): void {
    // Said on disk before the code changes: a hub killed a moment later finds the version and takes it out.
    Object.assign(edit.versions, { live: number, liveIn: tab || undefined, dirty: true, refused: undefined });
    this.edits.save();
    const done = this.ledger.write(planAgain(kept.wrote), edit, `put version ${number} of a note in, for the person to try`);
    if (!done.ok) {
      Object.assign(edit.versions, { ...OUT_OF_CODE, refused: done.why });
      this.edits.save();
      this.edits.log('failed', `Version ${number} was not put in the code to try: Last Word was not certain it could.`);
      return;
    }
    this.ledger.versionIn(edit.id, kept);
    this.watch(edit, tab, page);
    this.edits.log('done', `Put version ${number} in the code to try: ${listOf(done.files)}.`);
  }

  /** The record of a version that can be put in now, or why not. While an agent is at work, it could change the same files. */
  ready(id: string, number: number): VersionKept | { why: Refusal<BackReason> } {
    const kept = this.ledger.usable(id, number);
    const atWork = this.edits.all().some((edit) => edit.status === 'working');
    return 'why' in kept || !atWork ? kept : { why: { code: 'agent-at-work' } };
  }

  /** Takes out what the build of a version wrote, when that is kept whole. Says whether the code is as before the note. */
  takeOutBuilt(edit: InRound, number: number): boolean {
    const kept = this.ledger.usable(edit.id, number);
    if ('why' in kept) return false;
    const done = this.ledger.write(planBack([kept.wrote]), edit, `took version ${number} of a note out again, once the page had its picture`);
    if (!done.ok) {
      edit.versions.refused = done.why;
      this.edits.log('failed', `Version ${number} goes back through the agent: Last Word was not certain it could take it out of the code itself.`);
      return false;
    }
    edit.versions.dirty = undefined;
    edit.versions.refused = undefined;
    this.ledger.versionOut(edit.id);
    return true;
  }

  /** Takes the version being tried out again, and says whether it is out. When that is not certain, nothing is written. */
  takeOutLive(edit: InRound): boolean {
    const number = edit.versions.live;
    if (!number) return true;
    this.endWatch(edit.id);
    const kept = this.ledger.usable(edit.id, number);
    const plan = 'why' in kept ? ({ ok: false, why: kept.why } as const) : planBack([kept.wrote]);
    const done = this.ledger.write(plan, edit, `took version ${number} of a note out again, after the person tried it`);
    if (done.ok) {
      Object.assign(edit.versions, OUT_OF_CODE);
      this.ledger.versionOut(edit.id);
      this.edits.log('done', `Took version ${number} out of the code: ${listOf(done.files)} ${done.files.length === 1 ? 'is' : 'are'} as before the note.`);
    } else this.stuck(edit, number, done.why);
    edit.updatedAt = Date.now();
    this.edits.save();
    this.edits.changed();
    return done.ok;
  }

  /** A version is in the code, and the hub could not take it out: an agent does when the person asks. */
  private stuck(edit: InRound, number: number, why: Refusal<BackReason>): void {
    Object.assign(edit.versions, { live: number, liveIn: undefined, dirty: true, refused: why });
    edit.status = 'failed';
    edit.result = `Version ${number} is still in the code.`;
    this.edits.log('failed', `Version ${number} is still in the code: Last Word was not certain it could take it out.`);
  }

  /** Takes out a version that a hub which was killed left in the code, when every file is as that hub put it in. */
  leftLive(edit: InRound): void {
    const number = edit.versions.live!;
    const wrote = this.ledger.version(edit.id, number)?.wrote;
    const where = wrote && !wrote.incomplete ? standing(this.edits.root, wrote) : null;
    if (where?.at === 'before') Object.assign(edit.versions, OUT_OF_CODE);
    else if (where?.at === 'neither') this.stuck(edit, number, { code: 'changed-since', file: where.file });
    else if (this.takeOutLive(edit)) this.edits.log('done', `Version ${number} was still in the code when the dev server stopped. It was taken out.`);
    this.edits.save();
    this.edits.changed();
  }

  // ---- The page that tries it ----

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
    }, TRIAL_GONE_MS).unref();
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

  /** The hub stops: a version being tried is taken out. */
  close(): void {
    for (const edit of this.edits.all()) if (inRound(edit) && edit.versions.live && edit.status === 'landed') this.takeOutLive(edit);
    for (const id of [...this.watched.keys()]) this.endWatch(id);
  }
}
