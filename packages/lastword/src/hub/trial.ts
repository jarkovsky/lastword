import { type Change, type Edit, type SourceRange, type Versions, inRound, offered } from '../shared/protocol.js';
import type { BackReason, Refusal } from '../shared/why.js';
import { type FileChange, type Lost, type Places, findAgain, lostWith, pinEdits, placesBefore, placesWithout, textBefore } from './carry.js';
import type { DevServers } from './devservers.js';
import { type Edits, type InRound, holdsVersion } from './edits.js';
import type { Ledger } from './ledger.js';
import { type InCode, LIVE_FILE, type LiveRecord, dropLive, readLive, saveLive } from './live.js';
import { type Wrote, incomplete } from './record.js';
import { planSwap, stillIn } from './restore.js';
import { filesOf } from './said.js';

/** A note's versions with none of them in the code. */
export const OUT_OF_CODE = { live: undefined, liveIn: undefined, refused: undefined } as const satisfies Partial<Versions>;

/** What a version changed in the files. */
const changesOf = (one?: InCode): FileChange[] => one?.wrote.files.map(({ file, before, after }) => ({ file, from: before, to: after })) ?? [];

/** A note whose agent is done: its versions are there to compare, or there are none. */
export function settle(edit: InRound): void {
  const { versions } = edit;
  Object.assign(versions, { turn: undefined, again: undefined });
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
 * The one version that the code holds, of all notes, for the person to look at and use on the page. Flipping to another
 * swaps the two in one write. It comes out when its page leaves or the hub stops.
 *
 * What the code was without it is on disk before it goes in (`live.ts`). A version whose record cannot be kept does not go in.
 */
export class Trial {
  /** How long the page that shows a version may be gone before the version comes out: a page that is loaded again is back sooner. */
  goneMs = 8_000;
  /** Notes whose versions an agent says that reads the files itself, as one of the person's own does. */
  readonly readFor = new Set<string>();
  /** Where edits were that were made on what only a version has, by their ids. The code without it has no place for them. */
  private readonly lost = new Map<string, { id: string; number: number } & Lost>();
  /** The version in the code, with what puts the code back. */
  private held: LiveRecord | null = null;
  /** The page that shows it, and the wait for it to come back once it is gone. */
  private watching: { tab: string; page: string; timer?: NodeJS.Timeout } | null = null;
  /** How many streams each tab holds open. */
  private readonly tabs = new Map<string, number>();

  constructor(
    private readonly edits: Edits,
    private readonly ledger: Ledger,
    private readonly devServers: DevServers,
  ) {
    this.leftLive();
  }

  /** The version the code holds now, if any. */
  live(): InCode | undefined {
    return this.held?.into;
  }

  /**
   * Puts version `number` of a note in the code, in place of the one that is there; 0 puts the code back as it was.
   * `tab` and `page` say who looks at it. Returns the note, which says what came of it, or null when it has no such version.
   */
  show(id: string, number: number, tab: string, page: string): Edit | null {
    const edit = this.edits.get(id);
    // Versions can be looked at while more are being said: the agent that says them writes nothing.
    if (!edit || !inRound(edit) || !(edit.status === 'landed' || holdsVersion(edit) || (edit.status === 'working' && edit.versions.turn === 'make'))) return null;
    const { versions } = edit;
    if (number && !versions.list[number - 1]) return null;
    if (number && versions.live === number) this.watch(edit, tab, page);
    else if (number || versions.live) {
      // A tab that lost the version to another one a moment ago does not take it out there.
      if (number || !tab || !versions.liveIn || versions.liveIn === tab) this.swap(edit, number, tab, page);
    } else if (versions.refused) this.refuse(edit, undefined);
    return edit;
  }

  /** What a version's changes make of the files, on the code without the version that is in it now. */
  workOut(changes: Change[]): Wrote {
    return this.ledger.direct ? filesOf(this.edits.root, changes, this.held?.into.wrote) : incomplete('writes-nothing');
  }

  /**
   * Takes the version the code holds out, whichever note it is of, and puts `number` of this one in, 0 being none: all in
   * one write, or nothing is written. Says whether the code is as asked.
   */
  private swap(edit: InRound, number: number, tab = '', page = ''): boolean {
    const { id, versions } = edit;
    const { root } = this.edits;
    const held = this.held;
    const out = held ? stillIn(root, held.into.wrote) : undefined;
    if (held && out && 'why' in out) {
      this.stuck(held.into, out.why);
      return held.into.id === id ? false : this.refuse(edit, { code: 'other-version' });
    }

    let into: InCode | undefined;
    if (number) {
      const said = this.said(id, number);
      if ('why' in said) return this.refuse(edit, said.why);
      const wrote = this.workOut(said.changes);
      if (wrote.incomplete) {
        versions.list[number - 1].notKept = wrote.incomplete;
        return this.refuse(edit, wrote.incomplete);
      }
      into = { id, number, wrote };
    }

    const edits = this.edits.placed();
    const places = this.placesWithout(edits);
    if (into && !saveLive(root, { into, ...(held ? { out: held.into } : {}), places })) return this.refuse(edit, { code: 'write-failed', file: LIVE_FILE });
    if (into) this.ledger.lend(into.wrote.files);
    const done = this.ledger.put(planSwap(out as Wrote | undefined, into?.wrote), edit);
    if (!done.ok) {
      if (!into) return this.stuck(held!.into, done.why);
      if (held) saveLive(root, held);
      else dropLive(root);
      return this.refuse(edit, done.why);
    }

    this.held = into ? { into, places } : null;
    pinEdits(edits, places, changesOf(into));
    if (into) this.foundAgain(into);
    if (held) this.isOut(held.into);
    if (into) {
      Object.assign(versions, { live: number, refused: undefined });
      delete versions.list[number - 1].notKept;
      this.watch(edit, tab, page);
    } else {
      // The state says that no version is in before the record goes, so the two never say that one may be.
      this.edits.save();
      dropLive(root);
    }
    edit.updatedAt = Date.now();
    this.edits.changed();
    return true;
  }

  /**
   * What an agent said a version changes, when it can go in now. While an agent is at work in the code, it could change the
   * same files, or read the version there and take it for the code.
   */
  private said(id: string, number: number): { changes: Change[] } | { why: Refusal<BackReason> } {
    const changes = this.ledger.version(id, number);
    if (!changes) return { why: { code: 'no-record' } };
    const atWork = this.ledger.atWork || this.edits.all().some((edit) => edit.status === 'working' && (edit.versions?.turn !== 'make' || this.readFor.has(edit.id)));
    return atWork ? { why: { code: 'agent-at-work' } } : { changes };
  }

  /** Where each edit is in the code without the version that is in it. One made on what only the version has is remembered, for when it goes in again. */
  private placesWithout(edits: Edit[]): Record<string, Places> {
    const { into, places: before = {} } = this.held ?? {};
    const places = placesWithout(edits, before, changesOf(into));
    if (into) for (const edit of edits) if (places[edit.id].gone && !edit.target.gone) this.lost.set(edit.id, { ...into, ...lostWith(edit, into.wrote.files) });
    return places;
  }

  /** What was made on something only this version has is on the page again. */
  private foundAgain({ id, number, wrote }: InCode): void {
    for (const [of, lost] of this.lost) {
      const edit = this.edits.get(of);
      if (!edit?.target.gone) this.lost.delete(of);
      else if (lost.id === id && lost.number === number) findAgain(edit, lost, wrote.files);
    }
  }

  /** Takes the version the code holds out, and says whether none is in. When that is not certain, nothing is written. */
  takeOut(): boolean {
    const into = this.held?.into;
    const edit = into && this.edits.get(into.id);
    return !edit || !inRound(edit) || this.swap(edit, 0);
  }

  /** Takes it out because no one looks at it any more, and tells the person. */
  leave(): boolean {
    const number = this.held?.into.number;
    const out = this.takeOut();
    if (number && out) this.edits.log('done', `Took version ${number} out of the code: it is as before the note.`);
    return out;
  }

  /** The person's own tools may have put the code back already, as `git checkout` does: then nothing waits for the version. */
  notice(): void {
    const left = this.held && stillIn(this.edits.root, this.held.into.wrote);
    if (left && !('why' in left) && !left.files.length) this.takeOut();
  }

  /** Has the version in the code be there whole, after the person's own tools put some of its files back. Says whether it is. */
  complete(edit: InRound): boolean {
    const { wrote, number } = this.held!.into;
    const left = stillIn(this.edits.root, wrote);
    return 'why' in left || left.files.length === wrote.files.length || this.swap(edit, number, this.watching?.tab, this.watching?.page);
  }

  /**
   * Does work on the code without the version that is in it. The version goes in again when it still fits, and the dev
   * server hears of it all as one write. `files` are those the work is about, when that is known: a version that changed
   * none of them stays where it is. `work` is told whether the code is without it: one that could not come out is still
   * there, and one that an agent puts back is left to that agent.
   */
  aside<T>(work: (without: boolean) => T, files?: string[]): T {
    const held = this.held?.into;
    if (!held || files?.every((file) => !this.holds(file))) return work(true);
    if (this.ledger.atWork) return work(false);
    const { tab = '', page = '' } = this.watching ?? {};
    return this.devServers.asOne(() => {
      if (!this.takeOut()) return work(false);
      try {
        return work(true);
      } finally {
        const edit = this.edits.get(held.id);
        if (edit && inRound(edit)) this.swap(edit, held.number, tab, page);
      }
    });
  }

  /** What a file holds without the version in the code, or undefined when that did not change it. */
  readonly before = (file: string): string | null | undefined => this.held?.into.wrote.files.find((one) => one.file === file)?.before;

  /** Whether the version in the code changed this file. */
  holds(file: string): boolean {
    return this.before(file) !== undefined;
  }

  /** An edit made on the page as the version shows it, with the places it has in the code without that, or null when they are not certain. */
  without(edit: Edit): Edit | null {
    const places = placesBefore(edit, changesOf(this.held?.into));
    return places && { ...edit, target: { ...edit.target, parent: places.parent, callers: places.callers } };
  }

  /** Where a text that the code holds now starts in its file without the version, or null when that is not certain. */
  textWithout(source: SourceRange): number | null {
    return textBefore(source, changesOf(this.held?.into));
  }

  /** The version in the code is the person's own from now on: there is nothing to take out. */
  keep(): void {
    this.held = null;
    this.endWatch();
    dropLive(this.edits.root);
  }

  /** The version of a note is out of the code. */
  private isOut({ id }: InCode): void {
    this.endWatch();
    const edit = this.edits.get(id);
    if (!edit || !inRound(edit)) return;
    Object.assign(edit.versions, OUT_OF_CODE);
    this.ledger.putBackBy(id);
    if (edit.status === 'failed') settle(edit);
  }

  /** An agent put back what the hub could not take out. */
  putBack(): void {
    const held = this.held;
    if (!held) return;
    const edits = this.edits.placed();
    // A hub that was killed may have left the places of another version in the state: those on record stand.
    pinEdits(edits, { ...this.placesWithout(edits), ...held.places }, []);
    this.held = null;
    this.isOut(held.into);
    this.edits.save();
    dropLive(this.edits.root);
  }

  /** A version was not put in, and nothing was written: the code holds what it held. */
  private refuse(edit: InRound, why: Refusal<BackReason> | undefined): false {
    edit.versions.refused = why;
    this.edits.changed();
    return false;
  }

  /** A version is in the code, and the hub could not take it out: an agent does when the person asks. */
  private stuck({ id, number }: InCode, why: Refusal<BackReason>): false {
    const edit = this.edits.get(id);
    if (!edit || !inRound(edit)) return false;
    Object.assign(edit.versions, { live: number, refused: why });
    this.edits.changed();
    // An agent that still says the others goes on: the versions are there to compare when it is done.
    if (edit.status === 'working') return false;
    this.endWatch();
    if (edit.status !== 'failed') this.edits.log('failed', `Version ${number} is still in the code: Last Word was not certain it could take it out.`);
    Object.assign(edit, { status: 'failed', result: `Version ${number} is still in the code.`, updatedAt: Date.now() } satisfies Partial<Edit>);
    this.ledger.putBackBy(id, number);
    return false;
  }

  /**
   * A hub that was killed may have left a version in the code, in the middle of a swap too: the one the files hold most
   * of is in. It is taken out. When the files hold neither that nor the code as it was, the note says which file.
   */
  private leftLive(): void {
    const { root } = this.edits;
    const live = this.edits.all().filter((edit) => holdsVersion(edit)) as InRound[];
    // A version with no record was put in by an earlier version of Last Word.
    const record = readLive(root) ?? (live.length ? { into: { id: live[0].id, number: live[0].versions.live!, wrote: incomplete('no-record') }, places: {} } : null);
    if (!record) return;
    const { id, number, wrote } = record.into;
    if (this.edits.get(id)?.versions?.chosen) {
      // The hub was killed as the person chose it: it stays, and what it changed is the note's.
      this.ledger.endVersions(id, number, wrote);
      return dropLive(root);
    }
    for (const { versions } of live) Object.assign(versions, OUT_OF_CODE);
    const found = [record.into, record.out].flatMap((one) => (one ? [{ one, left: stillIn(root, one.wrote) }] : []));
    const sure = found.flatMap(({ one, left }) => ('why' in left ? [] : [{ one, left }])).sort((a, b) => b.left.files.length - a.left.files.length)[0];
    const unsure = found.flatMap(({ one, left }) => ('why' in left ? [{ one, why: left.why }] : []))[0];
    const one = sure?.left.files.length || !unsure ? sure.one : unsure.one;
    const edit = this.edits.get(one.id);

    this.held = { into: one, places: record.places };
    if (edit && inRound(edit)) edit.versions.live = one.number;
    const done = one === unsure?.one ? { ok: false as const, why: unsure.why } : this.ledger.put(planSwap(sure.left));
    if (!done.ok) return void this.stuck(one, done.why);
    if (done.files.length) this.edits.log('done', `Version ${one.number} was still in the code when the dev server stopped. It was taken out.`);
    this.putBack();
  }

  // ---- The page that shows it ----

  private watch(edit: InRound, tab: string, page: string): void {
    this.endWatch();
    edit.versions.liveIn = tab || undefined;
    this.watching = { tab, page };
    if (!this.tabs.has(tab)) this.pageGone();
  }

  private endWatch(): void {
    clearTimeout(this.watching?.timer);
    this.watching = null;
  }

  private pageGone(): void {
    if (this.watching) this.watching.timer ??= setTimeout(() => this.leave(), this.goneMs).unref();
  }

  /** A page in `tab` opened or closed its stream. */
  pageLinked(open: boolean, tab: string, page: string): void {
    const streams = (this.tabs.get(tab) ?? 0) + (open ? 1 : -1);
    if (streams > 0) this.tabs.set(tab, streams);
    else this.tabs.delete(tab);
    if (this.watching?.tab !== tab) return;
    if (open && page !== this.watching.page) this.leave();
    else if (open) {
      clearTimeout(this.watching.timer);
      this.watching.timer = undefined;
    } else if (streams <= 0) this.pageGone();
  }

  /** The hub stops: a version in the code is taken out. */
  close(): void {
    if (this.watching) this.leave();
    this.endWatch();
  }
}
