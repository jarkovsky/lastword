import { type Edit, type EditResult, type Look, type Reported, type Version, type Versions, inRound, notOffered, versionsToAsk } from '../shared/protocol.js';
import { type Edits, type InRound, holdsVersion, listOf, pinned, withAgent } from './edits.js';
import type { Ledger } from './ledger.js';
import type { Notes } from './notes.js';
import { type Restored, planAgain } from './restore.js';
import { OUT_OF_CODE, type Trial } from './trial.js';

/** How long a page has to take the picture of a version. */
const PICTURE_MS = 20_000;
const MAX_SAYS = 160;

/** The versions a page asks for with a note: how many, and nothing else. */
export function askedVersions(edit: Edit): Versions | undefined {
  const count = Number(edit.versions?.count);
  return edit.versions && pinned(edit) && Number.isFinite(count) ? { count: versionsToAsk(count), list: [] } : undefined;
}

/** What an agent is to do next with a note's versions: put the code back, or build the next one. */
function nextTurn({ versions }: InRound): Versions['turn'] {
  if (versions.dirty) return 'back';
  return !versions.stopped && versions.list.length < versions.count ? 'build' : undefined;
}

/** Moves a note on once a turn is over: to the next one, or to being ready to compare, or to nothing to compare. */
function goOn(edit: InRound): void {
  const { versions } = edit;
  Object.assign(versions, { waiting: undefined, turn: undefined });
  Object.assign(edit, { updatedAt: Date.now(), confirmedBy: undefined, result: undefined });
  if (nextTurn(edit)) {
    edit.status = 'sent';
    return;
  }
  if (versions.list.some((version) => !notOffered(version))) {
    const list = versions.list.map((version, index) => {
      const why = notOffered(version);
      return `${index + 1}. ${version.says}${why ? ` (${why})` : ''}`;
    });
    Object.assign(edit, { status: 'landed', confirmedBy: 'agent', result: `Versions to compare, each put back since: ${list.join(' ')}` });
    return;
  }
  const none = versions.list.every((version) => version.seen === 'same')
    ? 'None of the versions looked any different on the page.'
    : 'No page took a picture of the versions, so there is nothing to compare.';
  Object.assign(edit, { status: 'failed', result: `${versions.stopped ?? none} The code is as it was.` });
}

/** A round builds, pictures and takes out each version of a note. However it ends, the code is put back first. */
export class Rounds {
  /** How long the picture is waited for when no page is open: one that is loading again is back sooner. */
  noPageMs = 4_000;
  /** How many pages are open: with none, nobody takes the picture of a version. */
  private pages = 0;
  /** The wait for the picture of each note's version. */
  private readonly waits = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly edits: Edits,
    private readonly ledger: Ledger,
    private readonly notes: Notes,
    private readonly trial: Trial,
  ) {
    edits.on('drop', ({ id }) => this.endWait(id));
    for (const edit of edits.all()) {
      if (!inRound(edit)) continue;
      if (edit.versions.live) {
        trial.leftLive(edit);
        // One that was stuck in the code and is out now leaves the versions ready to compare again.
        if (edit.status === 'failed' && !holdsVersion(edit)) goOn(edit);
      } else this.awaitPicture(edit);
    }
  }

  /** An agent takes the note, for its next turn. From here until the code is as it was, it may hold part of a version. */
  begin(edit: InRound): void {
    edit.versions.turn = nextTurn(edit);
    if (edit.versions.turn === 'build') edit.versions.dirty = true;
  }

  /** What an agent did with its turn, and what comes next for it: nothing while the page is to take a picture. */
  report(edit: InRound, result: EditResult, seen: boolean): Reported['version'] {
    const { versions } = edit;
    const { turn } = versions;
    versions.turn = undefined;
    edit.updatedAt = Date.now();
    this.notes.settled(edit.id);
    if (!seen) this.ledger.markPartial(edit.id);
    const said = result.note ?? '';
    if (turn === 'build') {
      const number = versions.list.length + 1;
      if (result.status === 'applied') {
        const kept = this.ledger.usable(edit.id, number);
        const says = said.replace(/\s+/g, ' ').trim().slice(0, MAX_SAYS) || `Version ${number}`;
        versions.list.push({ says, ...('why' in kept ? { notKept: kept.why } : { kept: true }) });
        this.ledger.built(edit.id, number);
        versions.waiting = number;
        this.awaitPicture(edit);
        return undefined;
      }
      versions.stopped ??= `Version ${number} could not be built. ${said}`.trim();
      // An agent the hub watched, and that replaced nothing, left the code as it was.
      if (!this.trial.takeOutBuilt(edit, number) && seen && !this.ledger.madeFor(edit.id)) versions.dirty = undefined;
      this.ledger.setVersion(edit.id, number, null);
    } else if (result.status === 'failed') {
      edit.status = 'failed';
      edit.result = `${versions.live ? `Version ${versions.live} is still in the code: the agent could not put it back.` : 'The code may still hold one of the versions: it could not be put back.'} ${said}`.trim();
      if (!versions.live) versions.stopped ??= 'No more were made after a version could not be put back.';
      return undefined;
    } else {
      Object.assign(versions, OUT_OF_CODE);
      this.ledger.versionOut(edit.id);
    }
    goOn(edit);
    return edit.status === 'sent' ? 'next' : edit.status === 'landed' ? 'ready' : undefined;
  }

  /** The person stops a round. An agent in the middle of a turn is not cut off: it reports, and what it built is put back. */
  stop(edit: InRound, atWork = false): void {
    const { versions } = edit;
    versions.stopped ??= 'Stopped by you.';
    if (atWork) return;
    edit.updatedAt = Date.now();
    // The page is about to take the picture of what the code holds. It is put back after that.
    if (edit.status === 'working' && versions.waiting) return;
    if (versions.dirty && !versions.waiting && !versions.live) {
      const number = versions.list.length + 1;
      this.trial.takeOutBuilt(edit, number);
      this.ledger.setVersion(edit.id, number, null);
    }
    if (versions.list.length || versions.dirty) {
      this.notes.settled(edit.id);
      goOn(edit);
      return;
    }
    // Nothing was made: like any edit taken back, the note waits on the page again, or stands as it was answered.
    Object.assign(versions, { stopped: undefined, turn: undefined });
    this.notes.backOff(edit);
  }

  /** The page looked at the version the code holds: it took its picture, saw no difference, or did not find the element. */
  see(id: string, number: number, seen: { look?: Look; same?: boolean }): boolean {
    const edit = this.edits.get(id);
    if (!edit || !inRound(edit) || edit.status !== 'working' || edit.versions.waiting !== number) return false;
    if (seen.look && !this.notes.looks.write(id, number, seen.look)) return false;
    this.pictured(edit, number, seen.look ? 'shown' : seen.same ? 'same' : 'unseen');
    return true;
  }

  private pictured(edit: InRound, number: number, seen: NonNullable<Version['seen']>): void {
    const { versions } = edit;
    this.endWait(edit.id);
    Object.assign(versions.list[number - 1], { seen, at: Date.now() });
    // Without a page there will be no picture of the next one either.
    if (seen === 'unseen') versions.stopped ??= `No page took a picture of version ${number}, so no more were made. Keep the page open while versions are made.`;
    this.trial.takeOutBuilt(edit, number);
    goOn(edit);
    this.edits.changed();
  }

  /** Waits for the page to look at the version the code holds, and goes on without it when none does. */
  private awaitPicture(edit: InRound): void {
    this.endWait(edit.id);
    const number = edit.versions.waiting;
    if (!number || edit.status !== 'working') return;
    const wait = setTimeout(() => this.pictured(edit, number, 'unseen'), this.pages ? PICTURE_MS : this.noPageMs);
    this.waits.set(edit.id, wait.unref());
  }

  private endWait(id: string): void {
    clearTimeout(this.waits.get(id));
    this.waits.delete(id);
  }

  /** How the page saw the version of a note that waits for its picture, once it has looked; null when none waits. */
  seen(id: string): Promise<Version['seen'] | null> {
    const number = this.edits.get(id)?.versions?.waiting;
    if (!number) return Promise.resolve(null);
    return new Promise((done) => {
      const look = (): void => {
        const versions = this.edits.get(id)?.versions;
        if (versions?.waiting === number) return;
        this.edits.off('change', look);
        done(versions?.list[number - 1]?.seen ?? 'unseen');
      };
      this.edits.on('change', look);
    });
  }

  /** A page opened or closed its stream. `tab` survives a reload. */
  pageLinked(open: boolean, tab: string, page: string): void {
    const had = this.pages;
    this.pages += open ? 1 : -1;
    if (tab) this.trial.pageLinked(open, tab, page);
    if (!had === !this.pages) return;
    for (const edit of this.edits.all()) if (inRound(edit)) this.awaitPicture(edit);
  }

  /**
   * The person chose a version. The hub leaves it in the code, or puts it in from its record; when it is not certain
   * it can, an agent builds it again. From then on the note is like any other.
   */
  use(id: string, number: number): Edit | null {
    const edit = this.edits.get(id);
    if (!edit || !inRound(edit) || withAgent(edit)) return null;
    const { versions } = edit;
    const version = versions.list[number - 1];
    const tried = versions.live === number;
    // One the hub could not take out may be used as well, as the code holds it now.
    const stuck = tried && edit.status === 'failed';
    if ((edit.status !== 'landed' && !stuck) || version?.seen !== 'shown') return null;
    if (versions.live && !tried && !this.trial.takeOutLive(edit)) return edit;
    if (!versions.live && versions.dirty) return null;

    const kept = tried ? this.ledger.usable(id, number) : this.trial.ready(id, number);
    const put: Restored = tried
      ? { ok: true, files: 'why' in kept ? [] : kept.wrote.files.map((one) => one.file) }
      : this.ledger.write('why' in kept ? { ok: false, why: kept.why } : planAgain(kept.wrote), edit, `put version ${number} of a note in, which the person chose to use`);
    this.trial.endWatch(id);
    this.notes.turnOver(edit);
    Object.assign(edit, { note: `Use version ${number}: ${version.says}`, undo: undefined });
    if (put.ok) {
      const files = put.files.length ? `: ${listOf(put.files)}` : '';
      Object.assign(versions, { ...OUT_OF_CODE, chosen: number, turn: undefined });
      this.notes.done(
        edit,
        stuck
          ? `Last Word left the code as it is now, with version ${number} in it.`
          : tried
            ? `Last Word left version ${number} in the code, as it was tried${files}.`
            : `Last Word put version ${number} in the code${files}.`,
      );
      this.ledger.endVersions(id, 'why' in kept ? undefined : kept);
      this.edits.save();
      this.edits.log('done', tried ? `Kept version ${number} in the code.` : `Put version ${number} in the code${files}.`);
    } else {
      Object.assign(versions, { chosen: number, turn: 'use', live: undefined, liveIn: undefined, refused: undefined });
      this.edits.handOver(edit, put.why);
    }
    this.edits.changed();
    return edit;
  }

  /** The person keeps the original: the note goes, once no version of it is in the code. Says whether it is gone. */
  keepOriginal(id: string): boolean {
    const edit = this.edits.get(id);
    if (!edit || !inRound(edit) || withAgent(edit)) return false;
    if (edit.versions.live) this.trial.takeOutLive(edit);
    if (holdsVersion(edit)) return false;
    this.edits.drop(id);
    this.edits.log('done', 'Kept the original. The versions are gone.');
    this.edits.changed();
    return true;
  }

  close(): void {
    for (const id of [...this.waits.keys()]) this.endWait(id);
    this.trial.close();
  }
}
