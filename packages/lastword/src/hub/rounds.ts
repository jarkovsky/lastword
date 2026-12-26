import { type Edit, type EditResult, type SaidVersion, type Versions, inRound, offered, versionsToAsk } from '../shared/protocol.js';
import { type Edits, type InRound, holdsVersion, listOf, pinned, withAgent } from './edits.js';
import type { Ledger } from './ledger.js';
import type { Notes } from './notes.js';
import { incomplete } from './record.js';
import { filesOf } from './said.js';
import { OUT_OF_CODE, type Trial } from './trial.js';

/** The versions a page asks for with a note: how many, and nothing else. */
export function askedVersions(edit: Edit): Versions | undefined {
  const count = Number(edit.versions?.count);
  return edit.versions && pinned(edit) && Number.isFinite(count) ? { count: versionsToAsk(count), list: [] } : undefined;
}

/** A note whose agent is done: its versions are there to compare, or there are none. */
function settle(edit: InRound): void {
  const { versions } = edit;
  Object.assign(versions, { turn: undefined });
  Object.assign(edit, { updatedAt: Date.now(), confirmedBy: undefined, result: undefined });
  if (offered(edit).length) {
    const list = versions.list.map((version, index) => `${index + 1}. ${version.says}${version.notKept ? ' (does not fit the code)' : ''}`);
    Object.assign(edit, { status: 'landed', confirmedBy: 'agent', result: `Versions to compare: ${list.join(' ')}` });
    return;
  }
  const unwritten = versions.list.some((version) => version.notKept?.code === 'writes-nothing');
  const none = unwritten ? 'Last Word is set to write no code itself, so it cannot show versions.' : versions.list.length ? 'None of the versions fits the code as it is.' : 'No versions were made.';
  Object.assign(edit, { status: 'failed', result: `${versions.stopped ?? none} The code is as it was.` });
}

/**
 * A round has an agent say the versions of a note, and the person compare them in the code itself. The agent changes
 * no file. The hub works each version out into whole files (`said.ts`), and `Trial` puts one at a time in the code.
 */
export class Rounds {
  constructor(
    private readonly edits: Edits,
    private readonly ledger: Ledger,
    private readonly notes: Notes,
    private readonly trial: Trial,
  ) {
    for (const edit of edits.all()) {
      if (!inRound(edit) || !edit.versions.live) continue;
      trial.leftLive(edit);
      // One that was stuck in the code and is out now leaves the versions ready to compare again.
      if (edit.status === 'failed' && !holdsVersion(edit)) settle(edit);
    }
  }

  /** An agent takes the note: to say its versions, or to put back one that the hub could not take out. */
  begin(edit: InRound): void {
    const { versions } = edit;
    versions.turn = versions.live ? 'back' : 'make';
    if (versions.turn === 'back' || !versions.list.length) return;
    // A run that was cut off said some of them. This one says them all again.
    versions.list = [];
    this.ledger.endVersions(edit.id);
  }

  /**
   * The versions an agent has said so far, in order. Those not heard before are worked out on the code as it is, and
   * kept. Nothing is written: the page can show each from now on.
   */
  said(edit: InRound, all: SaidVersion[]): void {
    const { versions } = edit;
    if (versions.turn !== 'make') return;
    // The person may look at one already: the others are made from the code without it.
    const under = versions.live ? this.ledger.version(edit.id, versions.live)?.wrote : undefined;
    for (const { says, changes } of all.slice(versions.list.length, versions.count)) {
      const number = versions.list.length + 1;
      const wrote = this.ledger.direct ? filesOf(this.edits.root, changes, under) : incomplete('writes-nothing');
      this.ledger.setVersion(edit.id, number, { wrote, changes });
      versions.list.push({ says: says || `Version ${number}`, ...(wrote.incomplete ? { notKept: wrote.incomplete } : {}) });
      edit.updatedAt = Date.now();
      this.edits.log('say', `Version ${number}: ${says}${wrote.incomplete ? ' (does not fit the code)' : ''}`);
    }
    this.edits.changed();
  }

  /** What an agent did with its turn: it said the versions, or put one back. Returns how many there are to compare. */
  report(edit: InRound, result: EditResult): number {
    const { versions } = edit;
    this.notes.settled(edit.id);
    if (versions.turn === 'back') {
      if (result.status === 'failed') {
        Object.assign(versions, { turn: undefined });
        Object.assign(edit, { status: 'failed', updatedAt: Date.now(), result: `Version ${versions.live} is still in the code: the agent could not put it back. ${result.note ?? ''}`.trim() });
        return 0;
      }
      Object.assign(versions, OUT_OF_CODE);
      this.ledger.versionOut(edit.id);
    } else {
      this.said(edit, result.versions ?? []);
      if (result.status === 'failed' || !versions.list.length) versions.stopped ??= `The agent made no versions. ${result.note ?? ''}`.trim();
    }
    settle(edit);
    return offered(edit).length;
  }

  /** The person stops a round. An agent in the middle of its turn is not cut off here: the run is, and then this is called again. */
  stop(edit: InRound, atWork = false): void {
    const { versions } = edit;
    if (atWork) return;
    const { turn } = versions;
    this.notes.settled(edit.id);
    if (turn === 'back' || (versions.live && edit.status === 'failed')) {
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
    if (versions.live !== number) return edit;

    const kept = this.ledger.version(id, number);
    const files = kept?.wrote.files.map((one) => one.file) ?? [];
    this.trial.endWatch(id);
    this.notes.turnOver(edit);
    Object.assign(edit, { note: `Use version ${number}: ${version.says}`, undo: undefined });
    Object.assign(versions, { ...OUT_OF_CODE, chosen: number, turn: undefined });
    const where = files.length ? `: ${listOf(files)}` : '';
    this.notes.done(edit, stuck ? `Last Word left the code as it is now, with version ${number} in it.` : `Version ${number} is in the code${where}.`);
    this.ledger.endVersions(id, kept ?? undefined);
    this.ledger.tellAgents(edit, files, `put version ${number} of a note in, which the person chose to use`);
    this.edits.save();
    this.edits.log('done', `Kept version ${number} in the code${where}.`);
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
    this.trial.close();
  }
}
