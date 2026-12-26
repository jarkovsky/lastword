import type { ProjectIndex } from '../core/project.js';
import { type Edit, type EditResult, type Reported, type SaidVersion, type Version, type Versions, inRound, offered, versionsToAsk } from '../shared/protocol.js';
import { plainTry } from '../shared/why.js';
import { type Edits, type InRound, listOf, pinned, withAgent } from './edits.js';
import { SHEET } from './handed.js';
import type { Ledger } from './ledger.js';
import type { Notes } from './notes.js';
import { reachOf } from './reach.js';
import type { FileTurn } from './record.js';
import { parsed } from './said.js';
import { OUT_OF_CODE, type Trial, settle } from './trial.js';

/** The versions a page asks for with a note: how many, and nothing else. */
export function askedVersions(edit: Edit): Versions | undefined {
  const count = Number(edit.versions?.count);
  return edit.versions && pinned(edit) && Number.isFinite(count) ? { count: versionsToAsk(count), list: [] } : undefined;
}

/** A version that does not fit the code, as it was said, and why. */
export interface Missed extends SaidVersion {
  number: number;
  why: string;
}

/**
 * A round has an agent say the versions of a note, and the person compare them in the code itself. The agent changes
 * no file. The hub works each version out into whole files (`said.ts`), and `Trial` puts one at a time in the code.
 */
export class Rounds {
  /**
   * What an agent of the person's own said of a note, while it says those that did not fit once more. The page hears of
   * none until then: the agent reads the files meanwhile, and no version may be in them.
   */
  private readonly heard = new Map<string, { all: SaidVersion[]; missed: number[] }>();

  /** The versions are looked at one after the other. */
  private looking = Promise.resolve();

  constructor(
    private readonly edits: Edits,
    private readonly index: ProjectIndex,
    private readonly ledger: Ledger,
    private readonly notes: Notes,
    private readonly trial: Trial,
  ) {}

  /**
   * An agent takes the note: to say its versions, or to put back one that the hub could not take out. The hub's `own` is
   * handed the files. Any other reads them itself.
   */
  begin(edit: InRound, own: boolean): void {
    const { versions } = edit;
    if (own) this.trial.readFor.delete(edit.id);
    else this.trial.readFor.add(edit.id);
    versions.turn = versions.live ? 'back' : 'make';
    if (versions.turn === 'back' || !versions.list.length) return;
    // A run that was cut off said some of them. This one says them all again.
    Object.assign(versions, { list: [], again: undefined });
    this.ledger.endVersions(edit.id);
  }

  /**
   * The versions an agent has said so far, in order. Those not heard before are worked out on the code as it is, and
   * kept. Nothing is written: the page can show each from now on. `numbers` are those it was asked for.
   */
  said(edit: InRound, all: SaidVersion[], numbers = Array.from({ length: edit.versions.count }, (_, index) => index + 1)): void {
    const { versions } = edit;
    if (versions.turn !== 'make') return;
    for (const [index, number] of numbers.slice(0, all.length).entries()) {
      if (versions.again ? !versions.again.includes(number) : versions.list[number - 1]) continue;
      const { says, changes } = all[index];
      const { incomplete: notKept, files } = parsed(this.trial.workOut(changes));
      this.ledger.setVersion(edit.id, number, changes);
      const version: Version = { says: says || `Version ${number}`, ...(notKept ? { notKept } : {}), ...(files.some(({ file }) => SHEET.test(file)) ? { styles: true } : {}) };
      versions.list[number - 1] = version;
      // Code this cannot read must not stop the hub: nothing is said of that version then.
      this.looking = this.looking.then(() => this.lookBeyond(edit, version, files)).catch(() => undefined);
      versions.again = versions.again?.filter((one) => one !== number);
      edit.updatedAt = Date.now();
      this.edits.log('say', `Version ${number}: ${says}${notKept ? ' (does not fit the code)' : ''}`);
    }
    this.edits.changed();
  }

  /** Says what a version changes that is used away from the note's element as well. The version is there to compare meanwhile. */
  private async lookBeyond(edit: InRound, version: Version, files: FileTurn[]): Promise<void> {
    const reach = await reachOf(this.index, files, () => this.trial.without(edit)?.target, (file) => this.trial.before(file));
    if (!reach.length || !edit.versions.list.includes(version)) return;
    version.reach = reach;
    this.edits.changed();
  }

  /** The page that shows a version says that it does not run, and what was said of it, or that it runs after all. */
  ran(id: string, number: number, broken?: string): void {
    const edit = this.edits.get(id);
    const version = edit && inRound(edit) && edit.versions.live === number ? edit.versions.list[number - 1] : undefined;
    if (!version || version.broken === broken) return;
    version.broken = broken;
    this.edits.changed();
  }

  /** The versions said that do not fit the code, to be asked for once more. The page shows that they are being made again. */
  askAgain(edit: InRound): Missed[] {
    const { versions } = edit;
    const all = versions.list.map(({ says }, index) => ({ says, changes: this.ledger.version(edit.id, index + 1) ?? [] }));
    const missed = this.missedOf(all);
    if (missed.length) versions.again = missed.map(({ number }) => number);
    this.edits.changed();
    return missed.map((one) => ({ ...one, ...all[one.number - 1] }));
  }

  /**
   * What an agent did with its turn: it said the versions, or put one back. Returns how many there are to compare, or
   * which of them do not fit the code when an agent of the person's own may say those once more: it still has the note.
   */
  report(edit: InRound, result: EditResult, own: boolean): Pick<Reported, 'versions' | 'missed'> {
    const { versions } = edit;
    this.notes.settled(edit.id);
    if (versions.turn === 'back') {
      if (result.status === 'failed') {
        Object.assign(versions, { turn: undefined });
        Object.assign(edit, { status: 'failed', updatedAt: Date.now(), result: `Version ${versions.live} is still in the code: the agent could not put it back. ${result.note ?? ''}`.trim() });
        return { versions: 0 };
      }
      this.trial.putBack();
    } else {
      const all = result.versions ?? [];
      const missed = own || this.heard.has(edit.id) ? [] : this.missedOf(all);
      if (missed.length) {
        this.heard.set(edit.id, { all, missed: missed.map(({ number }) => number) });
        return { missed };
      }
      if (!this.leftOff(edit, all)) {
        this.said(edit, all);
        if (result.status === 'failed' || !versions.list.length) versions.stopped ??= `The agent made no versions. ${result.note ?? ''}`.trim();
      }
    }
    settle(edit);
    return { versions: offered(edit).length };
  }

  /** Those of the versions said that do not fit the code, and why. */
  private missedOf(all: SaidVersion[]): { number: number; why: string }[] {
    return all.flatMap(({ changes }, index) => {
      const { incomplete: why } = parsed(this.trial.workOut(changes));
      return why && why.code !== 'writes-nothing' ? [{ number: index + 1, why: plainTry(why) }] : [];
    });
  }

  /**
   * An agent of the person's own was told which versions do not fit. `better` is what it says in their place, or nothing
   * when it went away or came for other work. Says whether there was such a note, whose versions are now there to compare.
   */
  leftOff(edit: InRound, better: SaidVersion[] = []): boolean {
    const heard = this.heard.get(edit.id);
    if (!heard) return false;
    this.heard.delete(edit.id);
    const { all, missed } = heard;
    // One that says all of them once more is taken at its word.
    this.said(edit, better.length > missed.length ? better : all.map((version, index) => better[missed.indexOf(index + 1)] ?? version));
    settle(edit);
    return true;
  }

  /** The person stops a round. An agent in the middle of its turn is not cut off here: the run is, and then this is called again. */
  stop(edit: InRound, atWork = false): void {
    const { versions } = edit;
    if (this.leftOff(edit) || atWork) return;
    const { turn } = versions;
    this.notes.settled(edit.id);
    if (turn === 'back' || (versions.live && edit.status !== 'working')) {
      Object.assign(versions, { turn: undefined });
      Object.assign(edit, { status: 'failed', updatedAt: Date.now(), result: `Version ${versions.live} is still in the code.` });
    } else if (versions.list.length) {
      // What was said before the stop is there to compare.
      settle(edit);
    } else {
      // Nothing was made: like any edit taken back, the note waits on the page again.
      Object.assign(versions, { turn: undefined, stopped: undefined });
      this.notes.backOff(edit);
    }
  }

  /** A page opened or closed its stream. `tab` survives a reload. */
  pageLinked(open: boolean, tab: string, page: string): void {
    if (tab) this.trial.pageLinked(open, tab, page);
  }

  /**
   * The person chose a version. The hub leaves it in the code, or puts it in. From then on the note is like any
   * other: answered, to resolve or reject. When the hub cannot put it in, the note says why and nothing changes.
   */
  use(id: string, number: number): Edit | null {
    const edit = this.edits.get(id);
    if (!edit || !inRound(edit) || withAgent(edit)) return null;
    const { versions } = edit;
    const version = versions.list[number - 1];
    // One the hub could not take out may be used as well, as the code holds it now.
    const stuck = versions.live === number && edit.status === 'failed';
    if ((edit.status !== 'landed' && !stuck) || !version || version.notKept) return null;
    const tried = versions.live === number;
    if (!tried) this.trial.show(id, number, '', '');
    if (versions.live !== number || !this.trial.complete(edit)) return edit;

    const wrote = this.trial.live()!.wrote;
    const files = wrote.files.map((one) => one.file);
    this.notes.turnOver(edit);
    Object.assign(edit, { note: `Use version ${number}: ${version.says}`, undo: undefined });
    Object.assign(versions, { ...OUT_OF_CODE, chosen: number, turn: undefined });
    const where = files.length ? `: ${listOf(files)}` : '';
    this.notes.done(edit, stuck ? `Last Word left the code as it is now, with version ${number} in it.` : `Version ${number} is in the code${where}.`);
    // The state says so before anything else does. A hub that is killed from here on does the rest when it starts again.
    this.edits.save();
    this.ledger.endVersions(id, number, wrote);
    this.trial.keep();
    this.ledger.tellAgents(edit, files, `put version ${number} of a note in, which the person chose to use`);
    this.edits.log('done', `Kept version ${number} in the code${where}.`);
    this.edits.changed();
    return edit;
  }

  /** The person keeps the original: the note goes, once no version of it is in the code. Says whether it is gone. */
  keepOriginal(id: string): boolean {
    const edit = this.edits.get(id);
    if (!edit || !inRound(edit) || withAgent(edit)) return false;
    if (edit.versions.live && !this.trial.leave()) return false;
    this.edits.drop(id);
    this.edits.log('done', 'Kept the original. The versions are gone.');
    this.edits.changed();
    return true;
  }

  close(): void {
    this.trial.close();
  }
}
