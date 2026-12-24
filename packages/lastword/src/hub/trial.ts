import { type AgentActivity, type Edit, type MadeLog, type Versions, inRound } from '../shared/protocol.js';
import { WRITES_NOTHING } from '../shared/why.js';
import type { Records, VersionKept } from './records.js';
import { NO_RECORD, type Restored, notComplete, planAgain, planBack, since, standing } from './restore.js';

/**
 * A version of a note in the code, put in and taken out again by the hub itself, from the record of its build
 * (`records.ts`), through `restore.ts`. A version that was built is taken out once the page has its picture
 * (`takeOutBuilt`). One the hub keeps whole can be tried: the hub puts its code in (`tryVersion`), only one at a time,
 * and takes it out again when the person flips to another, keeps the original, hides the editor or leaves the page,
 * or when the hub stops; a hub that was killed takes it out when it starts again (`leftLive`). Whenever the hub cannot
 * take a version out, it writes nothing, and the note says which version is in the code and why; an agent puts it
 * back when the person asks.
 * It stands apart from the store because it needs little of a note's life: what is kept of each version, the one way
 * into the code, and the pages that are open (`pageLinked`), which end a trial whatever the person or an agent says.
 * What it needs of the store is `TrialHost`.
 */

/**
 * How long a page that tries a version may be gone before the hub takes the version out of the code again. A page
 * that is loaded again, as a swap of the code itself may cause, is back well within it; one that was closed is not.
 */
export const TRIAL_GONE_MS = 8_000;
/** Why a version is not tried while an agent is at work, in the dev server's words. */
export const AGENT_AT_WORK = 'an agent is at work in the code';
/** A note's versions with none of them in the code. */
export const OUT_OF_CODE = { live: undefined, liveIn: undefined, dirty: undefined, refused: undefined } as const satisfies Partial<Versions>;
/** A copy of what was replaced for a version, to hand an agent that puts it back; with none kept, a list that says it misses everything. */
export const madeOf = (log: MadeLog | undefined): MadeLog => (log ? structuredClone(log) : { list: [], partial: true });

/** Files named for a person: a few, then how many more. */
export function listOf(files: string[]): string {
  return files.length <= 3 ? files.join(', ') : `${files.slice(0, 3).join(', ')} and ${files.length - 3} more`;
}

/** What a trial needs of the store: the notes and what is kept of them, and the ways to write into the code and to say so. */
export interface TrialHost {
  readonly root: string;
  readonly options: { readonly direct?: boolean };
  readonly edits: Map<string, Edit>;
  readonly records: Records;
  /** What was replaced in the code for each note, for an agent that is to put it back. */
  readonly made: Map<string, MadeLog>;
  /** Writes a plan into the code, and has the store look at the code afresh after it (`Store.writeTurn`). */
  writeTurn(plan: ReturnType<typeof planBack>, edit: Edit, did: string): Restored;
  log(kind: AgentActivity['kind'], text: string): void;
  save(): void;
  changed(): void;
  /** Moves a note's versions on, once no agent has the note (`Store.goOn`). */
  goOn(edit: Edit & { versions: Versions }): void;
}

export class Trial {
  /** The page that tries each note's version, by its tab and path, and the wait for it to come back once it is gone. */
  private trials = new Map<string, { tab: string; page: string; timer?: NodeJS.Timeout }>();
  /** How many streams of the state each tab holds open, and the path of the page in it. */
  private tabs = new Map<string, { open: number; page: string }>();

  constructor(private readonly store: TrialHost) {}

  /**
   * Takes out of the code what the build of version `number` wrote, when the hub keeps that whole: the code is then
   * as it was before the note, and nothing is left to put back. Says whether it did.
   */
  takeOutBuilt(edit: Edit & { versions: Versions }, number: number): boolean {
    const kept = this.swappable(this.store.records.version(edit.id, number));
    if (typeof kept === 'string') return false;
    const done = this.store.writeTurn(planBack([kept.wrote]), edit, `took version ${number} of a note out again, once the page had its picture`);
    if (!done.ok) {
      edit.versions.refused = done.why;
      this.store.log('failed', `Version ${number} goes back through the agent: Last Word was not certain it could take it out of the code itself.`);
      return false;
    }
    edit.versions.dirty = undefined;
    edit.versions.refused = undefined;
    this.store.made.delete(edit.id);
    return true;
  }

  /** The record of a version, when the hub may write from it; otherwise why not, in the dev server's words. */
  swappable(kept: VersionKept | null): VersionKept | string {
    if (!this.store.options.direct) return WRITES_NOTHING;
    if (!kept) return NO_RECORD;
    return notComplete(kept.wrote) ?? kept;
  }

  /** Whether an agent is at work on any edit: then the hub puts no version in, since it could change the same files. */
  agentAtWork(): boolean {
    return [...this.store.edits.values()].some((edit) => edit.status === 'working');
  }

  /**
   * Puts version `number` of a note in the code for the person to try, from what the hub keeps of it, taking out the
   * one that is in it first; 0 only takes that out, or forgets why the last one asked for was not put in. `tab` and
   * `page` say which page tries it: the trial ends when that page is gone. Returns the note, which says what came of
   * it, or null when its versions are not to compare.
   */
  tryVersion(id: string, number: number, tab: string, page: string): Edit | null {
    const edit = this.store.edits.get(id);
    // Versions that are still made, or a version stuck in the code, are not tried.
    if (!edit || !inRound(edit) || edit.status !== 'landed') return null;
    const versions = edit.versions;
    if (number && versions.live === number) {
      this.watchTrial(edit, tab, page);
      return edit;
    }
    // Taking it out is for the tab that tries it. Another tab that asks is one that lost it to that tab a moment
    // ago and has not heard yet: it changes nothing. A version it asks for is put in, in place of the one there.
    if (!number && tab && versions.liveIn && versions.liveIn !== tab) return edit;
    if (versions.live && !this.takeOutLive(edit)) return edit;
    if (!number) {
      // The page has moved on from a version that was not put in: why it was not goes from the card.
      if (versions.refused && !versions.dirty) {
        versions.refused = undefined;
        this.store.changed();
      }
      return edit;
    }
    if (versions.dirty || versions.list[number - 1]?.seen !== 'shown') return null;
    const kept = this.swappable(this.store.records.version(id, number));
    if (typeof kept === 'string' || this.agentAtWork()) {
      versions.refused = typeof kept === 'string' ? kept : AGENT_AT_WORK;
      this.store.changed();
      return edit;
    }
    // Said on disk before the code changes: a hub killed a moment later finds the version and takes it out.
    Object.assign(versions, { live: number, liveIn: tab || undefined, dirty: true, refused: undefined });
    this.store.save();
    const done = this.store.writeTurn(planAgain(kept.wrote), edit, `put version ${number} of a note in, for the person to try`);
    if (!done.ok) {
      Object.assign(versions, { ...OUT_OF_CODE, refused: done.why });
      this.store.save();
      this.store.log('failed', `Version ${number} was not put in the code to try: Last Word was not certain it could.`);
      this.store.changed();
      return edit;
    }
    // What leads from the code now back to how it was before the note, for an agent that is to put it back.
    this.store.made.set(id, madeOf(kept.made));
    this.watchTrial(edit, tab, page);
    this.store.log('done', `Put version ${number} in the code to try: ${listOf(done.files)}.`);
    this.store.changed();
    return edit;
  }

  /**
   * Takes the version a note's code holds for a trial out again. When the hub cannot do that with certainty it writes
   * nothing, and the note says which version is still in the code and why: it waits for an agent to put the code back.
   * Says whether the version is out.
   */
  takeOutLive(edit: Edit & { versions: Versions }): boolean {
    const versions = edit.versions;
    const number = versions.live;
    if (!number) return true;
    this.endWatch(edit.id);
    const kept = this.swappable(this.store.records.version(edit.id, number));
    const done = typeof kept === 'string' ? ({ ok: false, why: kept } as const) : this.store.writeTurn(planBack([kept.wrote]), edit, `took version ${number} of a note out again, after the person tried it`);
    if (done.ok) {
      Object.assign(versions, OUT_OF_CODE);
      this.store.made.delete(edit.id);
      // A version that was stuck in the code and is out now leaves the versions ready to compare again.
      if (edit.status === 'failed') this.store.goOn(edit);
      this.store.log('done', `Took version ${number} out of the code: ${listOf(done.files)} ${done.files.length === 1 ? 'is' : 'are'} as before the note.`);
    } else this.stuck(edit, number, done.why);
    edit.updatedAt = Date.now();
    this.store.save();
    this.store.changed();
    return done.ok;
  }

  /** A version is in the code and the hub could not take it out: the note says so, and an agent puts it back when asked. */
  private stuck(edit: Edit & { versions: Versions }, number: number, why: string): void {
    Object.assign(edit.versions, { live: number, liveIn: undefined, dirty: true, refused: why });
    edit.status = 'failed';
    edit.result = `Version ${number} is still in the code.`;
    this.store.log('failed', `Version ${number} is still in the code: Last Word was not certain it could take it out.`);
  }

  /**
   * Takes out a version that a hub which was stopped without warning left in the code: only when every file is as
   * the hub put it in, and not at all when nothing of it is there. Anything else is not the hub's to touch: the
   * note says which file changed.
   */
  leftLive(edit: Edit & { versions: Versions }): void {
    const number = edit.versions.live!;
    const kept = this.store.records.version(edit.id, number);
    const where = kept && !kept.wrote.incomplete ? standing(this.store.root, kept.wrote) : null;
    if (where?.at === 'before') {
      // The hub stopped before the version was in, or after it was out again.
      Object.assign(edit.versions, { live: undefined, liveIn: undefined, dirty: undefined });
      this.store.changed();
      return;
    }
    if (where?.at === 'neither') {
      this.stuck(edit, number, since(where.file));
      this.store.save();
      this.store.changed();
      return;
    }
    if (this.takeOutLive(edit)) this.store.log('done', `Version ${number} was still in the code when the dev server stopped. It was taken out.`);
  }

  /** Watches the page that tries a note's version: once it is gone for longer than a reload takes, the version comes out. */
  private watchTrial(edit: Edit & { versions: Versions }, tab: string, page: string): void {
    this.endWatch(edit.id);
    edit.versions.liveIn = tab || undefined;
    const trial: { tab: string; page: string; timer?: NodeJS.Timeout } = { tab, page };
    this.trials.set(edit.id, trial);
    if (!this.tabs.get(tab)?.open) this.trialGone(edit.id);
  }

  private trialGone(id: string): void {
    const trial = this.trials.get(id);
    if (!trial || trial.timer) return;
    trial.timer = setTimeout(() => {
      trial.timer = undefined;
      const edit = this.store.edits.get(id);
      if (edit && inRound(edit) && edit.versions.live && !this.tabs.get(trial.tab)?.open) this.takeOutLive(edit);
    }, TRIAL_GONE_MS);
    trial.timer.unref();
  }

  endWatch(id: string): void {
    clearTimeout(this.trials.get(id)?.timer);
    this.trials.delete(id);
  }

  /** A page in `tab` opened or closed its stream of the state, on `page`: see `Store.pageLinked`. */
  pageLinked(open: boolean, tab: string, page: string): void {
    const now = this.tabs.get(tab) ?? { open: 0, page };
    now.open = Math.max(0, now.open + (open ? 1 : -1));
    if (open) now.page = page;
    if (now.open) this.tabs.set(tab, now);
    else this.tabs.delete(tab);
    for (const [id, trial] of [...this.trials]) {
      if (trial.tab !== tab) continue;
      const edit = this.store.edits.get(id);
      if (!edit || !inRound(edit)) continue;
      if (!open && !now.open) this.trialGone(id);
      else if (open && page !== trial.page) this.takeOutLive(edit);
      else if (open) {
        clearTimeout(trial.timer);
        trial.timer = undefined;
      }
    }
  }

  /** The hub stops: a version being tried is taken out (`Store.close`). */
  close(): void {
    for (const edit of this.store.edits.values()) if (inRound(edit) && edit.versions.live && edit.status === 'landed') this.takeOutLive(edit);
    for (const id of [...this.trials.keys()]) this.endWatch(id);
  }
}
