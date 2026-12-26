import { mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { ProjectIndex } from '../core/project.js';
import { type Change, type Edit, type Made, type MadeLog, type SelfWrite, inRound, lastAsked } from '../shared/protocol.js';
import { savedRefusal } from '../shared/why.js';
import { asCall } from './apart.js';
import type { FileChange } from './carry.js';
import type { Census } from './census.js';
import type { DevServers } from './devservers.js';
import { type Edits, asWas, holdsVersion, listOf, pinned, withAgent } from './edits.js';
import { replaceFile } from './files.js';
import { Histories, type Rest, heldBy } from './histories.js';
import { USING } from './names.js';
import { type Moments, leftWanting } from './needed.js';
import { realPath } from './paths.js';
import { type FileTurn, type Turn, type Wrote, incomplete, noSecrets, textIn } from './record.js';
import type { Swap } from './replace.js';
import { type Plan, type Refused, type Restored, clearing, recover, refused, writePlan } from './restore.js';
import { secretLike } from './secrets.js';

/** How much is kept for one note, and for all of them together. */
const MAX_WROTE = 8 * 1024 * 1024;
const MAX_KEPT = 32 * 1024 * 1024;
/** How much of what was replaced for one note is kept: so many replacements, each text so long. */
const MAX_MADE = 60;
const MAX_MADE_TEXT = 20_000;
/** How many of Last Word's own writes the agents are told of, and how much of what the note of each asked. */
const MAX_SELF_WRITES = 40;
const MAX_SELF_NOTE = 160;

const changeOf = ({ file, before, after }: FileTurn): FileChange => ({ file, from: before, to: after });

/** What was replaced, when the hub did not see it. */
const NOT_SEEN: MadeLog = { list: [], partial: true };

/** What a version replaces in the code, for an agent that is to put it back when the hub cannot. */
const madeOf = (changes: Change[]): MadeLog => ({ list: changes.map(({ file, from, to }): Made => (from ? { file, from, to } : { file })) });

/** One run on a note, or the version of it that the person uses. What was written is in the histories of the files. */
interface Ran extends Pick<Wrote, 'dirs' | 'incomplete'> {
  /** Which file each of its changes was in: a history that does not hold them all is no record of the note. */
  changed?: string[];
  /** When the person chose the version. */
  used?: number;
}

/** What is kept for one note. */
interface Kept {
  turns: Ran[];
  /** What an agent said each version changes, by the version's number less one. */
  versions: (Change[] | null)[];
  /** What was replaced, for an agent that puts the code back when the hub cannot. */
  made?: MadeLog;
}

const NOTHING: Kept = { turns: [], versions: [] };

/** A run of the hub's own agent that is under way. */
interface UnderWay {
  /** The note it is on; empty when it is on anything else, which is never given back. */
  note: string;
  /** Whether it puts back a version of the note, which Last Word could not take out. That is in no file's history. */
  undoes: boolean;
  turn: Turn;
  /** The files whose changes went on record while it goes on. */
  files: string[];
  /** The notes that Last Word took out of the code while it goes on, and the files it wrote for that. */
  back: { edit: Edit; files: string[] }[];
}

/**
 * What the hub's own agent wrote for each note, and the one way the hub writes it back. Saved at once, a file for
 * each note in `.lastword/wrote`, so that a hub that is killed still has it.
 */
export class Ledger {
  /** The project folder, as the file system names it. */
  private readonly root: string;
  private readonly dir: string;
  private readonly histories: Histories;
  private underWay: UnderWay | null = null;
  /** What Last Word wrote itself while the census for the next run is taken, which may have read a file before that. */
  private meanwhile = new Map<string, string | null>();
  private readonly notes = new Map<string, Kept>();
  /** How large the record of each note is. */
  private readonly sizes = new Map<string, number>();
  /** The record that stands for each run under way, until it says what it did. */
  private readonly begun = new Map<string, Ran>();
  /** What a file held when the agent first began on a note, by the note's id. Only this hub knows it: a census is not kept on disk. */
  private readonly atFirst = new Map<string, (file: string) => string | null | undefined>();
  /** What files held before a version went into them, and when they were last touched by then. */
  private readonly lent = new Map<string, { text: string; touched: number }>();
  /** What Last Word changed in the code itself, for agents that read the code before. */
  private selfWrites: (SelfWrite & { number: number })[] = [];
  private written = 0;
  /** How many of those there had been when each agent last took work. */
  private readonly told = new Map<string, number>();

  constructor(
    private readonly edits: Edits,
    private readonly index: ProjectIndex,
    /** Whether the hub may write into source files by itself. */
    readonly direct: boolean,
    private readonly devServers: DevServers,
  ) {
    this.root = realPath(edits.root) ?? edits.root;
    this.dir = join(edits.root, '.lastword', 'wrote');
    this.histories = new Histories(edits.root);
    edits.on('drop', (edit) => this.forget(edit.id));
    const undone = recover(edits.root);
    // A dev server that ran on meanwhile hears of them when it listens again.
    devServers.wrote(undone.map((file) => ({ file })));
    if (undone.length) edits.log('done', `A write into the code was cut short when the dev server stopped: ${listOf(undone)} went back as ${asWas(undone)}.`);
    this.load();
    for (const edit of edits.cutOff) this.markPartial(edit.id);
  }

  // ---- What the agent wrote ----

  /** A run is to begin. Whether what it writes has to be known: it is on a note that can be turned down, or another such note is there. */
  follows(edits: Edit[]): boolean {
    this.meanwhile.clear();
    return edits.some(pinned) || this.histories.open;
  }

  /**
   * The hub's own agent begins on these edits. Until `ended` the record of a note says it was cut off, so that a hub
   * killed meanwhile never takes what it finds in the code for how it was.
   */
  began(edits: Edit[], turn: Turn): void {
    const note = edits.find(pinned);
    for (const [file, text] of this.meanwhile) turn.wrote(file, text);
    const undoes = !!note && inRound(note);
    this.underWay = { note: note?.id ?? '', undoes, turn, files: [], back: [] };
    if (!note || undoes) return;
    if (!this.atFirst.has(note.id)) {
      const own = new Map(this.meanwhile);
      this.atFirst.set(note.id, (file) => (own.has(file) ? own.get(file) : turn.held(file)));
    }
    const cut = incomplete('killed');
    this.begun.set(note.id, cut);
    this.keep(note.id, { turns: [...this.of(note.id), cut] });
  }

  /**
   * Keeps what the run wrote, whole, and what it replaced. `cutOff` is a census for one that did not say all it did.
   * Gives the files it changed, or null when they are not all known.
   */
  ended(made: Made[], cutOff?: Census): string[] | null {
    const { note: id, undoes, turn, files, back } = this.underWay!;
    this.underWay = null;
    const all = turn.end(cutOff);
    const wrote = JSON.stringify(all).length > MAX_WROTE ? incomplete('too-much') : all;
    const known = pinned(this.edits.get(id));
    if (made.length && known) this.keep(id, { made: longer(this.madeFor(id), made) });
    if (undoes) this.edits.carry(wrote.files.map(changeOf));
    else {
      for (const one of wrote.files) this.record(known ? id : '', one);
      if (known) this.ran(id, wrote, files);
    }
    if (wrote.incomplete?.code === 'changed-meanwhile') this.doubt(back, wrote.incomplete.file!);
    this.letGo();
    return wrote.incomplete ? null : [...new Set([...files, ...wrote.files.map((one) => one.file)])];
  }

  /**
   * The run did not go on from what Last Word had put back in a file. Its agent may have read the file just before and
   * written it just after, with what was taken out in it: the person is told, and can have the agent look.
   */
  private doubt(back: UnderWay['back'], file: string): void {
    for (const { edit, files } of back) {
      if (!files.includes(file) || this.edits.get(edit.id) !== edit || !edit.direct) continue;
      const result = `Last Word took this out of ${file} while the agent wrote that file for something else. What was changed for this note may be in it again.`;
      Object.assign(edit, { status: 'failed', direct: undefined, confirmedBy: undefined, result, updatedAt: Date.now() } satisfies Partial<Edit>);
    }
  }

  /** The hub could not follow the run to its end: what it changed is not known. */
  lost(edits: Edit[]): void {
    this.underWay = null;
    for (const { id } of edits) this.markPartial(id);
  }

  /** A change of a file goes on record, for a note or for something that is never given back. */
  private record(note: string, one: FileTurn): void {
    this.histories.add(note, one);
    this.edits.carry([changeOf(one)]);
  }

  /** A run on a note is over. `settled` are the files whose changes went on record while it went on. */
  private ran(id: string, wrote: Wrote, settled: string[] = []): void {
    this.keep(id, { turns: [...this.of(id).filter((turn) => turn !== this.begun.get(id)), ranOf(wrote, settled)] });
    this.begun.delete(id);
  }

  /** Keeps all records together within `MAX_KEPT`: the whole files of the notes touched longest ago go first. */
  private letGo(): void {
    const size = (): number => [...this.sizes.values()].reduce((sum, one) => sum + one, this.histories.size);
    if (size() <= MAX_KEPT) return;
    const spare = this.edits.all().filter((edit) => this.of(edit.id).length && !withAgent(edit));
    for (const { id } of spare.sort((a, b) => a.updatedAt - b.updatedAt)) {
      if (size() <= MAX_KEPT) return;
      this.histories.letGo(id);
      this.keep(id, { turns: [incomplete('let-go')] });
    }
  }

  /** An agent of the person's own has the note. What it changes is not seen, so the hub cannot put it back. */
  unseen(id: string): void {
    if (pinned(this.edits.get(id))) this.ran(id, incomplete('own-agent'));
  }

  /** Whether the hub's own agent is at work in the code, also on a note that was taken back meanwhile. */
  get atWork(): boolean {
    return this.underWay !== null;
  }

  /** What is known of each run on a note. */
  private of(id: string): Ran[] {
    return this.notes.get(id)?.turns ?? [];
  }

  /** The files that were changed for a note, as far as that is known: each as often as it was. */
  changedFor(id: string): string[] {
    return this.of(id).flatMap((turn) => turn.changed ?? []);
  }

  /** What was replaced in the code for a note so far. */
  madeFor(id: string): MadeLog | undefined {
    return this.notes.get(id)?.made;
  }

  /** Says that more may have been replaced for a note than is kept. */
  markPartial(id: string): void {
    if (pinned(this.edits.get(id))) this.keep(id, { made: { ...(this.madeFor(id) ?? NOT_SEEN), partial: true } });
  }

  /** Nothing is left to put back for a note: the code is as it was before it, or it is resolved. */
  forget(id: string): void {
    this.begun.delete(id);
    this.atFirst.delete(id);
    this.histories.forget(id);
    this.keep(id, { turns: [], versions: [], made: undefined });
  }

  // ---- Versions ----

  /** What an agent said a version changes. */
  version(id: string, number: number): Change[] | null {
    return this.notes.get(id)?.versions[number - 1] ?? null;
  }

  setVersion(id: string, number: number, changes: Change[]): void {
    const versions = [...(this.notes.get(id)?.versions ?? [])];
    while (versions.length < number - 1) versions.push(null);
    versions[number - 1] = changes;
    this.keep(id, { versions });
  }

  /** A version that the hub could not take out is for an agent to put back: what it replaced leads there. With no version, none is. */
  putBackBy(id: string, version?: number): void {
    const changes = version && this.version(id, version);
    if (changes || this.madeFor(id)) this.keep(id, { made: changes ? madeOf(changes) : undefined });
  }

  /**
   * The round is over. `wrote`, of the version the person uses, is what was changed for the note from now on: until then
   * no history knew of it. A hub that was killed before it was done with that says so again, and it counts once.
   */
  endVersions(id: string, chosen?: number, wrote?: Wrote): void {
    if (!wrote) return this.keep(id, { versions: [] });
    if (this.of(id).length) return;
    const has = this.histories.of(id);
    for (const one of wrote.files) if (!has.includes(one.file)) this.histories.add(id, one);
    const changes = chosen && this.version(id, chosen);
    this.keep(id, { versions: [], turns: [{ ...ranOf(wrote), used: Date.now() }], made: changes ? madeOf(changes) : NOT_SEEN });
    this.letGo();
  }

  // ---- What the hub writes ----

  /**
   * Takes what was changed for a note out of the code, and leaves all that was changed for anything else since. Nothing
   * is written unless every file it was changed in is certain. `changed` are those files, which someone may have put
   * back already, and `others` says that other changes stay in them. The record stays until `tookOut`.
   */
  putBack(edit: Edit): (Restored & { ok: true; changed: string[]; others: boolean; rest: Rest[] }) | Refused {
    const { id } = edit;
    const turns = this.of(id);
    if (!turns.length) return refused('no-record');
    const missing = turns.find((turn) => turn.incomplete)?.incomplete;
    if (missing) return { ok: false, why: missing };
    for (const file of this.histories.of(id)) if (!this.settle(file)) return refused('being-changed', file);
    const lost = notIn(this.changedFor(id), this.histories.changesOf(id));
    if (lost !== undefined) return refused('record-gone', lost);
    const held = new Map<string, string | null>();
    for (const file of this.histories.of(id)) {
      const now = textIn(this.root, file);
      // A version that could not come out of the code is no change to go on from.
      if (now === undefined || (now !== this.histories.held(file) && this.edits.all().some(holdsVersion))) return refused('changed-since', file);
      held.set(file, now);
    }
    const rest = this.histories.without(id, held);
    if ('why' in rest) return { ok: false, why: rest.why };
    const then = new Map(rest.map(({ file, history }) => [file, heldBy(history)]));
    // As they are on disk, which someone may have changed this moment: the agent, on the next note, or the person.
    const files = this.histories.before(id).flatMap(({ file, before }) => {
      const now = textIn(this.root, file);
      return now === undefined ? [] : { file, before, now, then: then.has(file) ? then.get(file)! : now };
    });
    const wanting = leftWanting(files, () => this.touchedSince(edit));
    if (wanting !== undefined) return refused('built-on', wanting);
    const changes = rest.map(({ file, now }) => ({ file, from: now, to: then.get(file)! }));
    const done = this.put({ changes, make: [], clear: clearing(this.dirsOf(id)) }, edit);
    if (!done.ok) return done;
    this.edits.carry(changes);
    this.tellAgents(edit, done.files, 'put the code back as it was before a note, which the person rejected');
    this.underWay?.back.push({ edit, files: changes.map(({ file }) => file) });
    return { ...done, changed: rest.map(({ file }) => file), others: rest.some((one) => one.others), rest };
  }

  /**
   * What was changed for a note is out of the code, and its record goes. The state on disk says so by then: a hub that
   * is killed before that still has the record, and the note is turned down once more.
   */
  tookOut(id: string, rest: Rest[]): void {
    const dirs = this.dirsOf(id);
    this.histories.tookOut(rest);
    this.forget(id);
    this.leaveTo(dirs);
  }

  /** The folders that were made for a note. */
  private dirsOf(id: string): string[] {
    return this.of(id).flatMap((turn) => turn.dirs ?? []);
  }

  /** A folder that was made for a note, and holds something for others now, goes with the last of them. */
  private leaveTo(dirs: string[]): void {
    for (const dir of dirs) {
      const under = this.underWay && !this.underWay.undoes && this.underWay.turn.namesIn(dir) ? [this.underWay.note] : [];
      for (const id of new Set([...this.histories.notesIn(dir), ...under])) if (id) this.keep(id, { turns: [...this.of(id), { dirs: [dir] }] });
    }
  }

  /** The files that are not followed and were touched since a note was made, whoever did it. What they held before that may not be known. */
  private touchedSince({ id, createdAt }: Edit): Moments[] {
    // A disk may keep times in whole seconds.
    const since = (this.of(id)[0]?.used ?? createdAt) - 1000;
    const before = this.atFirst.get(id);
    return this.index.touchedSince(since, USING).flatMap((file) => {
      const now = this.histories.has(file) || secretLike(file) ? null : textIn(this.root, file);
      const lent = this.lent.get(file);
      return now && !(lent?.text === now && lent.touched < since) ? { file, before: before?.(file) ?? null, now, then: now } : [];
    });
  }

  /** A version is about to go into these files. Once it is out again they hold what they do now, and nobody else touched them. */
  lend(files: FileTurn[]): void {
    for (const { file, before } of files) {
      const touched = this.lent.get(file)?.text === before ? undefined : this.index.touchedAt(file);
      if (before !== null && touched !== undefined) this.lent.set(file, { text: before, touched });
    }
  }

  /**
   * Last Word is about to write a file. What the run under way has made of it goes on record first, so that both stay
   * known; false when that cannot be told now.
   */
  settle(file: string): boolean {
    if (!this.underWay) return true;
    const { note, undoes, turn, files } = this.underWay;
    // Half of a version put back is no change to keep.
    if (undoes) return !turn.names(file);
    const made = turn.settle(file);
    if (made) {
      this.record(pinned(this.edits.get(note)) ? note : '', made);
      files.push(file);
    }
    return made !== undefined;
  }

  /** Last Word wrote a retyped text into a file, which holds no version meanwhile. */
  retyped({ file, from, to }: FileChange, words: Swap): void {
    if (from === null || to === null) return;
    if (this.histories.has(file)) this.histories.add('', { file, before: from, after: to, calls: [asCall(from, words)] });
    this.wrote(file, to);
  }

  /** Last Word wrote a file itself, which is no work of the run that is under way or about to begin. */
  private wrote(file: string, text: string | null): void {
    if (this.underWay) this.underWay.turn.wrote(file, text);
    else this.meanwhile.set(file, text);
  }

  /** Writes a plan into the code for a note. A version that is only looked at comes and goes so too, and `Trial` moves the places of notes for it. */
  put(plan: Plan | Refused, edit?: Edit): Restored {
    const done = writePlan(this.edits.root, plan);
    if (!done.ok || 'why' in plan) return done;
    // The dev server first: the person waits for the page, and nothing else here is seen.
    const written = plan.changes.filter(({ from, to }) => from !== to);
    const number = this.devServers.wrote(written.map(({ file, from, to }) => ({ file, ...(from === null ? { event: 'add' as const } : to === null ? { event: 'unlink' as const } : {}) })));
    if (edit) edit.code = number;
    this.index.reread(done.files);
    for (const { file, to } of written) this.wrote(file, to);
    return done;
  }

  /** Keeps for the agents that these files were changed by Last Word itself for a note, and what for. */
  tellAgents(edit: Edit, files: string[], did: string): void {
    const note = lastAsked(edit).slice(0, MAX_SELF_NOTE);
    this.selfWrites.push(...files.map((file) => ({ number: ++this.written, file, did, note })));
    this.selfWrites = this.selfWrites.slice(-MAX_SELF_WRITES);
  }

  /** What Last Word changed itself since this agent last asked. One this hub does not know is told all that is kept. */
  since(agent: string): SelfWrite[] {
    const seen = this.told.get(agent) ?? 0;
    this.told.set(agent, this.written);
    return this.selfWrites.filter((one) => one.number > seen).map(({ file, did, note }) => ({ file, did, note }));
  }

  // ---- On disk ----

  private keep(id: string, change: Partial<Kept>): void {
    const { turns, versions, made } = { ...(this.notes.get(id) ?? NOTHING), ...change };
    const kept: Kept = { turns, versions, made };
    const file = /^[\w-]{1,80}$/.test(id) ? join(this.dir, `${id}.json`) : null;
    const nothing = !turns.length && !versions.length && !made;
    const text = JSON.stringify(kept);
    if (nothing) {
      this.notes.delete(id);
      this.sizes.delete(id);
    } else {
      this.notes.set(id, kept);
      this.sizes.set(id, text.length);
    }
    if (!file) return;
    try {
      if (nothing) return rmSync(file, { force: true });
      mkdirSync(this.dir, { recursive: true });
      replaceFile(file, text);
    } catch {
      // The project folder may be read-only: the record lives as long as the hub.
    }
  }

  private load(): void {
    let names: string[] = [];
    try {
      names = readdirSync(this.dir);
    } catch {
      // Nothing kept yet.
    }
    const found = names.map((name) => ({ name, edit: this.edits.get(name.replace(/\.json$/, '')) }));
    for (const { name, edit } of found.sort((a, b) => (a.edit?.updatedAt ?? 0) - (b.edit?.updatedAt ?? 0))) {
      const kept = edit ? readKept(join(this.dir, name)) : null;
      if (!edit || !kept) {
        rmSync(join(this.dir, name), { force: true });
        continue;
      }
      // An earlier version kept what each run wrote with the note, and did not say by which calls.
      const turns = kept.turns.map((turn) => ({ ...turn, ...noSecrets({ files: [], ...turn }) }));
      for (const one of turns.flatMap((turn) => turn.files)) this.histories.add(edit.id, one);
      this.keep(edit.id, { ...kept, turns: turns.map((turn) => ({ ...ranOf(turn, turn.changed), ...(turn.used ? { used: turn.used } : {}) })) });
    }
    this.histories.keepOnly((note) => {
      const { turns, versions } = this.notes.get(note) ?? NOTHING;
      return turns.length + versions.length > 0;
    });
    for (const edit of this.edits.all()) if (this.of(edit.id).length && isBack(edit)) this.finish(edit.id);
    for (const [id, made] of Object.entries(madeBefore(this.edits.root))) if (this.edits.get(id) && Array.isArray(made?.list)) this.keep(id, { made });
  }

  /** The hub was killed when it had put a note back and said so, and before the record of it was gone. */
  private finish(id: string): void {
    const rest = this.histories.without(id);
    if ('why' in rest) this.forget(id);
    else this.tookOut(id, rest);
  }
}

/** Whether Last Word put back itself what was changed for a note. */
const isBack = (edit: Edit): boolean => !!edit.undo && !!edit.direct && edit.status === 'landed';

const ranOf = ({ files, dirs, incomplete: why }: Wrote, settled: string[] = []): Ran => {
  const changed = [...settled, ...files.map(({ file }) => file)];
  return { ...(changed.length ? { changed } : {}), ...(dirs ? { dirs } : {}), ...(why ? { incomplete: why } : {}) };
};

/** A file that one of two lists names more often than the other, if there is one. */
function notIn(one: string[], other: string[]): string | undefined {
  const [a, b] = [one, other].map((files) => files.toSorted());
  return a.find((file, index) => file !== b[index]) ?? b[a.length];
}

/** A note's log with what one more run replaced. One that lost its start no longer leads all the way back, and says so. */
function longer(log: MadeLog | undefined, made: Made[]): MadeLog {
  const short = (text: string | undefined): boolean => text !== undefined && text.length <= MAX_MADE_TEXT;
  const added = made.map(({ file, from, to, all }): Made => ({
    file,
    // Half of a replacement says nothing about what to put back.
    ...(short(from) && short(to) ? { from, to } : {}),
    ...(all ? { all } : {}),
  }));
  const list = [...(log?.list ?? []), ...added];
  return { list: list.slice(-MAX_MADE), ...(log?.partial || list.length > MAX_MADE ? { partial: true } : {}) };
}

/** What a file of `.lastword/wrote` holds, or null when it does not read as such. */
function readKept(file: string): Kept | null {
  try {
    const { turns, versions = [], made } = JSON.parse(readFileSync(file, 'utf8')) as Kept;
    const state = (text: unknown): boolean => text === null || typeof text === 'string';
    const names = (list: unknown[]): boolean => list.every((one) => typeof one === 'string');
    if (!turns.every(({ changed = [] }) => names(changed))) return null;
    const wrote: Partial<Wrote>[] = turns;
    for (const { files = [], dirs = [] } of wrote) {
      if (!files.every((one) => typeof one.file === 'string' && state(one.before) && state(one.after)) || !names(dirs)) return null;
    }
    if (made !== undefined && !Array.isArray(made.list)) return null;
    for (const one of wrote) one.incomplete = savedRefusal(one.incomplete);
    // One run was on several notes at once then: what was replaced for each of them is not known.
    if (made?.list.some((one) => 'shared' in one)) made.partial = true;
    // An earlier version of Last Word kept the files of a version here, and not what an agent said of it.
    return { turns, versions: versions.map((one) => (Array.isArray(one) ? one : null)), made };
  } catch {
    return null;
  }
}

/** What an earlier version kept of replacements, by note: with the state, which is saved without it from now on. */
function madeBefore(root: string): Record<string, MadeLog> {
  try {
    return (JSON.parse(readFileSync(join(root, '.lastword', 'state.json'), 'utf8')) as { made?: Record<string, MadeLog> }).made ?? {};
  } catch {
    return {};
  }
}
