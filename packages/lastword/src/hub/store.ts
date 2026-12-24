import { EventEmitter } from 'node:events';
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { foldTypography } from '../core/markdown.js';
import { ProjectIndex, linkedPackages, normalizeText } from '../core/project.js';
import { type FileChange, carryStamps } from './carry.js';
import { Clips, type Recorded } from './clips.js';
import { Records, type VersionKept } from './records.js';
import { NOT_THE_SOURCE, placeFor, writeDirect } from './direct.js';
import { NO_RECORD, OWN_ONLY, type Restored, SHARED, TOO_MUCH, type Wrote, incomplete, notComplete, planAgain, planBack, recover, since, standing, writePlan } from './restore.js';
import {
  type AgentActivity,
  type AgentPresence,
  type AgentWork,
  type Clip,
  type Edit,
  type EditResult,
  type HubState,
  type Look,
  MOST_VERSIONS,
  type Made,
  type MadeLog,
  type OwnAgent,
  PAGE_TAG,
  type Reported,
  type SelfWrite,
  type VariationRequest,
  type Version,
  type Versions,
  inRound,
  newRound,
  notOffered,
  versionsToAsk,
} from '../shared/protocol.js';
import { ACROSS_TEXTS, NOT_SHOWN, WRITES_NOTHING, handedLine } from '../shared/why.js';

const AGENT_TIMEOUT_MS = 15_000;
const MAX_FINISHED_EDITS = 200;
const MAX_ACTIVITY = 60;
const MAX_VARIATIONS = 40;
const KINDS = new Set<Edit['kind']>(['text', 'block', 'note']);
/** How much of a note's conversation is kept: the latest turns. */
const MAX_TURNS = 40;
const MAX_NOTE = 4000;
/** How much of what an agent replaced for one note is kept: so many replacements, each text so long. */
const MAX_MADE = 60;
const MAX_MADE_TEXT = 20_000;
/** How much of what the hub's own agent wrote for one note is kept whole, in all: see `restore.ts`. */
const MAX_WROTE = 8 * 1024 * 1024;

/** The name the hub's own agent takes work under. What another agent does to the code for a note is not on record. */
export const OWN_AGENT = 'own';
/**
 * How long the hub waits for a page to take the picture of a version the code holds, and how long when no page
 * is open at all: one that is loading again is back within that.
 */
const PICTURE_MS = 20_000;
const NO_PAGE_MS = 4_000;
const MAX_SAYS = 160;
/**
 * How long a page that tries a version may be gone before the hub takes the version out of the code again. A page
 * that is loaded again, as a swap of the code itself may cause, is back well within it; one that was closed is not.
 */
export const TRIAL_GONE_MS = 8_000;
/** Why a version is not tried while an agent is at work, in the dev server's words. */
const AGENT_AT_WORK = 'an agent is at work in the code';
/** What a round of versions that the person stopped says. */
const STOPPED = 'Stopped by you.';
/** A note's versions with none of them in the code. */
const OUT_OF_CODE = { live: undefined, liveIn: undefined, dirty: undefined, refused: undefined } as const satisfies Partial<Versions>;
/** How many clips of one note are kept: the latest. An older turn of its conversation is handed over without its pictures. */
const MAX_CLIPS = 4;

/** What an edit that waits on the page to be sent starts from: nothing of an earlier sending is left on it. */
const UNSENT = {
  status: 'pending',
  result: undefined,
  previous: undefined,
  confirmedBy: undefined,
  direct: undefined,
  stopped: undefined,
  notWritten: undefined,
} as const satisfies Partial<Edit>;

/** An agent has the edit, or is to get it: the page cannot change it now. */
const withAgent = (edit: Edit): boolean => edit.status === 'sent' || edit.status === 'working';

/** The code is being changed for the edit, or has been: the page watches for what it shows. */
const inCode = (edit: Edit): boolean => edit.status === 'working' || edit.status === 'applied' || edit.status === 'landed';

/** A message about the page: a note pinned to nothing, which lives on in the activity, not in the list of changes. */
const isPageMessage = (edit: Edit): boolean => edit.kind === 'note' && edit.target.tag === PAGE_TAG;

/** A note pinned to an element: a conversation the person can answer back, and whose changes they can turn down. */
const isPinnedNote = (edit: Edit): boolean => edit.kind === 'note' && edit.target.tag !== PAGE_TAG;
/** How many of Last Word's own changes to files are kept for the agents, and how much of what their note asked. */
const MAX_SELF_WRITES = 40;
const MAX_SELF_NOTE = 160;

/**
 * Whether the code may hold one of a note's versions: one being built, one being tried, or one that could not be taken
 * out. The note is not thrown away or written over meanwhile, and nothing else is handed out.
 */
const holdsVersion = (edit: Edit | undefined): boolean => !!edit?.versions?.dirty;

/** A copy of what was replaced for a version, to hand an agent that puts it back; with none kept, a list that says it misses everything. */
const madeOf = (log: MadeLog | undefined): MadeLog => (log ? structuredClone(log) : { list: [], partial: true });

interface Persisted {
  edits: Edit[];
  /** Other wordings that were asked for and not yet picked from or turned down. */
  variations?: VariationRequest[];
  /** What the hub's own agent replaced in the code for a note, by the note's id. */
  made?: Record<string, MadeLog>;
}

/** A note as it stood when the person last answered it, to go back to when they take that answer back. */
interface Answered {
  note: string | undefined;
  result: string | undefined;
  status: Edit['status'];
  confirmedBy: Edit['confirmedBy'];
  undo: boolean | undefined;
  direct: boolean | undefined;
  stopped: boolean | undefined;
  /** The note's versions as they stood: an answer starts a new round, and a choice ends one. */
  versions: Versions | undefined;
  clip: Clip | undefined;
  /** How many turns the answer added to the note's history. */
  added: number;
}

export interface StoreOptions {
  /**
   * Lets the store write into source files by itself: a retyped text whose place is known beyond doubt,
   * and the code its own agent wrote for a note, when the record of it leaves no doubt (`restore.ts`): put
   * back when the person rejects the note, and for its versions, taken out, put in to try and taken out
   * again. Left out, every change waits for an agent.
   */
  direct?: boolean;
}

/**
 * Holds the edits of one project and moves them through their statuses.
 * Emits `change` whenever anything a page or an agent can see has changed.
 *
 * The life of an edit, and the methods that move it on:
 * - `pending`: made on the page and not sent (`saveEdit`). It comes back here when the person takes it
 *   from the agent (`recall`, `recallTaken`); an answer to a note that is taken back leaves the note as
 *   it stood before (`backOff`).
 * - `send` moves on what is `pending`, `failed` or `mismatch`. A retyped text whose place in the code is
 *   certain is written there at once and is `landed` (`writeAll`); everything else is `sent` (`handOver`).
 *   A note the person answers is sent again at once, its earlier turns kept (`follow`, `reject`).
 * - `sent` becomes `working` when an agent takes it (`takeWork`), and `sent` again when that agent leaves
 *   without a word (`returnTaken`) or the hub starts again.
 * - `working` becomes `landed`, `applied` or `failed` by the agent's `report`, or `landed` before that,
 *   when the code already holds the new words (`confirmTaken`) or the page shows them (`observe`).
 * - `applied` and `landed` become `landed` or `mismatch` by what the page shows (`observe`).
 * A finished edit is put back by a new edit that reverses it (`revert`). It is cleared by the person
 * (`dismiss`), and landed edits beyond a number, the oldest first (`prune`). Requests for other wordings
 * go `waiting`, `working`, then `done` or `failed`, beside the edits.
 */
export class Store extends EventEmitter {
  readonly index: ProjectIndex;
  /** What the local packages this project uses hold, by their folder. */
  private readonly packages = new Map<string, ProjectIndex>();
  private edits = new Map<string, Edit>();
  private variations = new Map<string, VariationRequest>();
  /** How many source literals matched an edit's old and new text when it was sent. */
  private countsAtSend = new Map<string, { before: number; after: number }>();
  /** When each agent's bridge was last heard from. */
  private agents = new Map<string, number>();
  /** How many connections each bridge holds open right now. */
  private links = new Map<string, number>();
  private waiting = new Set<string>();
  /** Bridges that wake their agent when edits are sent: what is sent is left for them. */
  private wakers = new Set<string>();
  /** Where each edit was written that the store put into the code by itself. */
  private wrote = new Map<string, string>();
  /** Which agent has each edit or variation request in hand. */
  private taken = new Map<string, string>();
  /** What the hub's own agent replaced in the code for each note. Not part of what a page is told: it can be long. */
  private made = new Map<string, MadeLog>();
  /** The page that tries each note's version, by its tab and path, and the wait for it to come back once it is gone. */
  private trials = new Map<string, { tab: string; page: string; timer?: NodeJS.Timeout }>();
  /** How many streams of the state each tab holds open, and the path of the page in it. */
  private tabs = new Map<string, { open: number; page: string }>();
  /** How each note stood before the answer of the person's that an agent now has. */
  private answered = new Map<string, Answered>();
  /**
   * What Last Word changed in the code by itself, in order, numbered, for an agent that saw the code before: it may
   * count on a change of its own that was put back since, or not know of a version that is in. The last few are kept.
   */
  private selfWrites: (SelfWrite & { number: number })[] = [];
  private selfWritten = 0;
  /** How many of Last Word's own changes there had been when each agent last took work. */
  private writesSeen = new Map<string, number>();
  /** The agent the hub runs by itself, when it has one. */
  private own: OwnAgent | undefined;
  private activity: AgentActivity[] = [];
  private activityId = 0;
  private saveTimer: NodeJS.Timeout | null = null;
  /** How many pages are open and listening: with none, nobody takes the picture of a version. */
  private pages = 0;
  /** The watch kept on each note whose version the page is to take a picture of. */
  private pictureTimers = new Map<string, NodeJS.Timeout>();
  private readonly file: string;
  /** Where the pictures of what notes are pinned to are kept, one file for each: they are large. */
  private readonly looks: string;
  /** What the hub's own agent wrote for each note, whole, so that it can put it back itself. */
  private readonly records: Records;
  /** The clips the person recorded for notes: their pictures, films and what moved. */
  private readonly clips: Clips;

  constructor(
    readonly root: string,
    private readonly options: StoreOptions = {},
  ) {
    super();
    this.setMaxListeners(0);
    this.index = new ProjectIndex(root);
    const dir = join(root, '.lastword');
    mkdirSync(dir, { recursive: true });
    // The folder holds this machine's edits and the hub's token: it ignores itself, so it never reaches git.
    try {
      writeFileSync(join(dir, '.gitignore'), '*\n', { flag: 'wx' });
    } catch {
      // Already there, or the folder cannot be written.
    }
    this.file = join(dir, 'state.json');
    this.looks = join(dir, 'looks');
    this.records = new Records(root);
    this.clips = new Clips(root);
    // Notes whose turn of versions was cut off by the hub stopping. What the agent changed in it may not have been heard.
    const cut: string[] = [];
    try {
      const saved = JSON.parse(readFileSync(this.file, 'utf8')) as Persisted;
      for (const edit of saved.edits ?? []) {
        // Kinds of edit that an earlier version made and this one no longer has.
        if (!KINDS.has(edit.kind)) continue;
        // An agent that held an edit when the hub stopped is gone: offer the edit again. A version the page
        // was to take a picture of is still in the code, and an open page still takes it.
        if (edit.status === 'working' && !edit.versions?.waiting) {
          if (edit.versions?.turn) cut.push(edit.id);
          edit.status = 'sent';
        }
        this.edits.set(edit.id, edit);
        // What the code held when the edit was sent went with the last hub. Counted again,
        // the agent's report can still be checked against the code.
        if (edit.status === 'sent') this.countForCheck(edit);
      }
      for (const request of saved.variations ?? []) {
        if (!request?.id || !request.text) continue;
        // Whoever was writing them is gone with the last hub: they are asked for again.
        if (request.status === 'working') request.status = 'waiting';
        this.variations.set(request.id, request);
      }
      for (const [id, log] of Object.entries(saved.made ?? {})) if (this.edits.has(id) && Array.isArray(log?.list)) this.made.set(id, log);
      // The agent that puts the code back is told that the record may miss something.
      for (const id of cut) this.markPartial(id);
    } catch {
      // No saved state yet.
    }
    // A picture whose note is gone is of no use to anyone. Those of a note's versions carry its number.
    try {
      for (const name of readdirSync(this.looks)) if (!this.edits.has(name.replace(/(\.\d)?\.json$/, ''))) rmSync(join(this.looks, name), { force: true });
    } catch {
      // No pictures yet.
    }
    // A write into the code that a hub killed in its middle left half done is undone first.
    const undone = recover(root);
    if (undone.length) this.log('done', `A write into the code was cut short when the dev server stopped: ${listOf(undone)} went back as ${asWas(undone)}.`);
    // What the agent wrote for a note is kept as long as the note; a hub started again still has it.
    this.records.load((id) => this.edits.has(id));
    // A version that was being tried when the hub stopped without taking it out is taken out first thing.
    for (const edit of this.edits.values()) if (edit.versions?.live && inRound(edit)) this.leftLive(edit);
    for (const edit of this.edits.values()) if (edit.status === 'working' && edit.versions?.waiting) this.awaitPicture(edit);
    this.clips.keep(this.heldClips());
  }

  state(): HubState {
    return {
      edits: [...this.edits.values()].sort((a, b) => a.createdAt - b.createdAt),
      variations: [...this.variations.values()],
      agent: this.presence(),
      writes: !!this.options.direct,
      activity: this.activity,
    };
  }

  presence(): AgentPresence {
    this.sweep();
    return {
      connected: this.agents.size > 0,
      waiting: [...this.waiting].some((id) => this.agents.has(id)),
      ...(this.own ? { own: this.own } : {}),
    };
  }

  /** Whether an agent of the person's own will take what is sent: one is waiting for it, or is woken by it. */
  externalTakes(): boolean {
    this.sweep();
    return [...this.waiting, ...this.wakers].some((id) => this.agents.has(id));
  }

  /** Says how the hub's own agent is doing. */
  setOwn(own: Partial<OwnAgent>): void {
    const next = { enabled: true, running: false, model: '', effort: '', ...this.own, ...own };
    if (JSON.stringify(next) === JSON.stringify(this.own)) return;
    this.own = next;
    this.emit('change');
  }

  /** Adds a line to what the person can follow of the agent's work. */
  log(kind: AgentActivity['kind'], text: string): void {
    const line = text.replace(/\s+/g, ' ').trim().slice(0, 600);
    if (!line) return;
    const last = this.activity[this.activity.length - 1];
    if (last && last.kind === kind && last.text === line && (kind === 'step' || kind === 'say')) return;
    this.activity = [...this.activity, { id: ++this.activityId, at: Date.now(), kind, text: line }].slice(-MAX_ACTIVITY);
    this.emit('change');
  }

  /**
   * Forgets agents that have gone quiet and offers what they had in hand again.
   * The hub runs this on a timer, so a page learns that its agent has left.
   */
  sweep(): void {
    const now = Date.now();
    let lost = false;
    for (const [id, seen] of this.agents) {
      if (this.links.get(id) || now - seen <= AGENT_TIMEOUT_MS) continue;
      this.forget(id);
      lost = true;
    }
    if (lost) this.changed();
  }

  // ---- The page ----

  /**
   * Creates an edit, or replaces one that no agent has in hand: it goes back to
   * waiting to be sent. An edit an agent is working on, or has finished, is left as it is.
   */
  saveEdit(edit: Edit): Edit {
    const existing = this.edits.get(edit.id);
    if (existing && (inCode(existing) || holdsVersion(existing))) return existing;
    const now = Date.now();
    const saved: Edit = { ...edit, ...UNSENT, versions: askedVersions(edit), createdAt: existing?.createdAt ?? now, updatedAt: now };
    // The hub alone says which clips there are: it wrote them, and an agent is pointed at them.
    saved.clip = existing?.clip;
    if (saved.thread) saved.thread = saved.thread.map(({ clip: _, ...turn }) => turn);
    if (saved.kind !== 'text' && !saved.target.parent && !saved.resolution) {
      // An element with no place of its own, as a Markdown file renders them: find it by its first words.
      const words = firstWords(saved.beforeHtml ?? '') || saved.before;
      const found = words ? this.index.resolve({ text: words, callers: saved.target.callers }) : undefined;
      if (found?.kind === 'literal') saved.resolution = found;
    }
    this.countsAtSend.delete(saved.id);
    this.edits.set(saved.id, saved);
    this.changed();
    return saved;
  }

  removeEdit(id: string): void {
    if (holdsVersion(this.edits.get(id))) return;
    if (this.dropEdit(id)) this.changed();
  }

  /** Drops an edit, and everything kept with it: its pictures first of all, and its clips with the next change. Every edit that goes, goes through here. */
  private dropEdit(id: string): boolean {
    const versions = this.edits.get(id)?.versions ? MOST_VERSIONS : 0;
    for (let version = 0; version <= versions; version++) {
      const file = this.lookFile(id, version);
      if (file) rmSync(file, { force: true });
    }
    this.stopWatch(id);
    this.endWatch(id);
    this.records.forget(id);
    this.made.delete(id);
    this.answered.delete(id);
    this.countsAtSend.delete(id);
    this.taken.delete(id);
    return this.edits.delete(id);
  }

  /** Where the picture of a note's element is kept: how it looked before the note, or `version` of it. */
  private lookFile(id: string, version = 0): string | null {
    return /^[\w-]{1,80}$/.test(id) ? join(this.looks, version ? `${id}.${version}.json` : `${id}.json`) : null;
  }

  /** Keeps how a note's element looked when the note was sent. False when there is no such note, or it is no picture. */
  saveLook(id: string, look: Look): boolean {
    return this.edits.get(id)?.kind === 'note' && this.writeLook(this.lookFile(id), look);
  }

  private writeLook(file: string | null, look: Look): boolean {
    if (!file || typeof look?.html !== 'string' || typeof look.mark !== 'string' || !(look.width > 0) || !(look.height > 0)) return false;
    try {
      mkdirSync(this.looks, { recursive: true });
      const kept: Look = { html: look.html, width: look.width, height: look.height, mark: look.mark, ...(typeof look.moves === 'string' ? { moves: look.moves.slice(0, 40) } : {}) };
      if (Number.isInteger(look.index) && Number.isInteger(look.of)) Object.assign(kept, { index: look.index, of: look.of });
      writeFileSync(file, JSON.stringify(kept));
      return true;
    } catch {
      // The project folder may be read-only: then there is no picture to compare with.
      return false;
    }
  }

  /** The picture of a note's element: how it looked when the note was sent, or how `version` of it looked. */
  look(id: string, version = 0): Look | null {
    const file = this.lookFile(id, version);
    if (!file || !this.edits.has(id)) return null;
    try {
      return JSON.parse(readFileSync(file, 'utf8')) as Look;
    } catch {
      return null;
    }
  }

  /**
   * Gives a note that waits to be sent what the person recorded of the page for it, in place of what was
   * recorded before, or takes its clip off with null. A clip that comes with an answer to a note is kept by
   * `follow`. Null when there is no such note, or the pictures cannot be written.
   */
  setClip(id: string, recorded: Recorded | null): Edit | null {
    const edit = this.edits.get(id);
    if (edit?.kind !== 'note' || edit.status !== 'pending') return null;
    const clip = recorded && this.clips.save(id, recorded);
    if (recorded && !clip) return null;
    edit.clip = clip ?? undefined;
    edit.updatedAt = Date.now();
    this.changed();
    return edit;
  }

  /** Where a picture of a clip is, by its path under `.lastword/clips`, when the name is one the hub makes. */
  clipFile(path: string): { dir: string; name: string } | null {
    return this.clips.file(path);
  }

  /** Every clip a note holds, with the one an answer took the place of. Clips held by none are removed in `changed`. */
  private *heldClips(): Iterable<Clip> {
    for (const edit of this.edits.values()) {
      if (edit.clip) yield edit.clip;
      for (const turn of edit.thread ?? []) if (turn.clip) yield turn.clip;
    }
    for (const stood of this.answered.values()) if (stood.clip) yield stood.clip;
  }

  /** Keeps a note's latest clips only: an older turn is handed over without its pictures. */
  private fewerClips(edit: Edit): void {
    const held = [...(edit.thread ?? []).filter((turn) => turn.clip), ...(edit.clip ? [edit] : [])];
    for (const old of held.slice(0, Math.max(0, held.length - MAX_CLIPS))) old.clip = undefined;
  }

  /** Lets go of every clip of a note whose code is as it was before it: what was recorded shows what is gone. Removed in `changed`. */
  private forgetClips(edit: Edit): void {
    edit.clip = undefined;
    for (const turn of edit.thread ?? []) turn.clip = undefined;
  }

  /** Clears edits that are finished, so the page stops showing them. A note whose version may be in the code stays. */
  dismiss(ids: string[]): void {
    let removed = false;
    for (const id of ids) {
      const edit = this.edits.get(id);
      if (edit && !withAgent(edit) && !holdsVersion(edit)) removed = this.dropEdit(id) || removed;
    }
    if (removed) this.changed();
  }

  /**
   * Takes an edit back from the agent, so it waits on the page again. An answer to a note
   * that is taken back leaves the note as it stood: answered, with the person to decide.
   */
  recall(id: string): Edit | null {
    const edit = this.edits.get(id);
    if (!edit || !withAgent(edit)) return edit ?? null;
    if (inRound(edit)) {
      // An agent that is in the middle of a turn is not cut off: it reports, and what it built is put back.
      if (this.taken.has(id)) edit.versions.stopped ??= STOPPED;
      else this.stopRound(edit, STOPPED);
    } else {
      this.taken.delete(id);
      this.countsAtSend.delete(id);
      this.backOff(edit);
    }
    this.changed();
    return edit;
  }

  /** Puts an edit an agent had, or was to get, back to where the person left it. */
  private backOff(edit: Edit): void {
    const stood = this.answered.get(edit.id);
    this.answered.delete(edit.id);
    edit.updatedAt = Date.now();
    if (!stood) {
      // Waiting again: sent once more, it may well be written into the code after all.
      edit.status = 'pending';
      edit.notWritten = undefined;
      return;
    }
    // A clip that came with the answer goes with it.
    edit.clip = stood.clip;
    edit.note = stood.note;
    edit.result = stood.result;
    edit.status = stood.status;
    edit.confirmedBy = stood.confirmedBy;
    edit.undo = stood.undo;
    edit.direct = stood.direct;
    edit.stopped = stood.stopped;
    edit.notWritten = undefined;
    edit.versions = stood.versions;
    edit.thread = edit.thread?.slice(0, Math.max(0, edit.thread.length - stood.added));
    if (!edit.thread?.length) edit.thread = undefined;
  }

  // ---- A note is a conversation ----

  /** A note the agent has answered, one way or the other: the person may answer back. */
  private answeredNote(id: string): Edit | null {
    const edit = this.edits.get(id);
    if (!edit || !isPinnedNote(edit)) return null;
    return edit.status === 'landed' || edit.status === 'failed' ? edit : null;
  }

  /** Moves what was asked and answered last into the note's history, and remembers how the note stood. */
  private turnOver(edit: Edit): void {
    const now = Date.now();
    const thread = [...(edit.thread ?? [])];
    const before = thread.length;
    // What the person asked last. A note that was turned down asked for nothing in words.
    // A clip belongs to the request it was recorded with, and goes into the history with it.
    const clip = edit.clip ? { clip: edit.clip } : {};
    if (edit.undo) thread.push({ by: 'person', text: '', at: edit.updatedAt, undo: true });
    else if (edit.note) thread.push({ by: 'person', text: edit.note, at: edit.updatedAt, ...clip });
    // What answered it last: the agent, or Last Word itself when it put the code back or the agent was stopped.
    if (edit.result) thread.push({ by: edit.direct || edit.stopped ? 'lastword' : 'agent', text: edit.result, at: now });
    this.answered.set(edit.id, {
      note: edit.note,
      result: edit.result,
      status: edit.status,
      confirmedBy: edit.confirmedBy,
      undo: edit.undo,
      direct: edit.direct,
      stopped: edit.stopped,
      versions: edit.versions && structuredClone(edit.versions),
      clip: edit.clip,
      added: thread.length - before,
    });
    edit.notWritten = undefined;
    edit.clip = undefined;
    edit.thread = thread.slice(-MAX_TURNS);
    // Sent as something new: what the agent said last is in the history, not a reason to try again,
    // so `handOver` keeps no `previous` of it.
    edit.status = 'pending';
  }

  /**
   * The person answers what the agent made of a note with another request: "even lighter".
   * It goes to the agent with everything said before. `shows` is what the element reads now,
   * and `recorded` what the person recorded of the page with the answer, if they did.
   */
  follow(id: string, note: string, shows?: string, recorded?: Recorded): Edit | null {
    const edit = this.answeredNote(id);
    const text = String(note ?? '').trim().slice(0, MAX_NOTE);
    // Versions are answered by choosing one, or the original: there is no second round of them.
    if (!edit || !text || inRound(edit)) return null;
    const clip = recorded ? this.clips.save(id, recorded) : undefined;
    if (clip === null) return null;
    this.turnOver(edit);
    edit.note = text;
    edit.undo = undefined;
    edit.clip = clip;
    this.fewerClips(edit);
    if (typeof shows === 'string' && shows.trim()) edit.before = shows.slice(0, 400);
    this.handOver(edit);
    this.changed();
    return edit;
  }

  /**
   * The person turns down what the agent made of a note. When the hub's record of what its own agent wrote
   * for the note leaves no doubt, the hub puts the code back itself, at once (`restore.ts`). Otherwise an agent
   * puts it back, told what was replaced when the hub knows, and the person is told why the hub did not.
   */
  reject(id: string): Edit | null {
    const edit = this.answeredNote(id);
    // What was put back already cannot be turned down again; a note that changed nothing has nothing to put back.
    // Versions leave the code as it was: the person keeps the original instead.
    if (!edit || edit.undo || inRound(edit) || (edit.status === 'failed' && !edit.thread?.length)) return null;
    this.turnOver(edit);
    edit.undo = true;
    const back = this.options.direct ? this.writeTurn(planBack(this.records.of(id)), edit, 'put the code back as it was before a note, which the person rejected') : null;
    if (back?.ok) {
      this.atBefore(edit);
      this.wroteItself(
        edit,
        back.files.length
          ? `Last Word put the code back as it was before this note: ${listOf(back.files)}.`
          : 'Nothing in the code was changed for this note, so there was nothing to put back.',
      );
      this.log('done', back.files.length ? `Put back ${listOf(back.files)} as ${asWas(back.files)} before the note.` : 'Nothing in the code was changed for the note.');
    } else {
      this.handOver(edit, back?.why);
    }
    this.changed();
    return edit;
  }

  /** The code is as it was before the note: nothing is left to put back, and what was recorded for it shows what is gone. */
  private atBefore(edit: Edit): void {
    this.made.delete(edit.id);
    this.records.forget(edit.id);
    this.forgetClips(edit);
  }

  /** A note whose code Last Word wrote itself: it has landed, as the code holds it, and says what was written. */
  private wroteItself(edit: Edit, result: string): void {
    this.answered.delete(edit.id);
    Object.assign(edit, { status: 'landed', confirmedBy: 'source', direct: true, stopped: undefined, previous: undefined, result, updatedAt: Date.now() } satisfies Partial<Edit>);
  }

  /**
   * Keeps what one turn of the hub's own agent wrote while it had these notes, whole (`recordTurn` in
   * `restore.ts`). A run that had several edits says nothing about which of them a file was changed for,
   * and a turn that cannot be kept whole says why: from then on the note's record is not written from.
   */
  addWrote(ids: string[], turn: Wrote): void {
    // Whose ever it was, a turn known whole moves the elements notes are pinned to.
    if (turn.incomplete === undefined) this.carryPlaces(turn.files.map(({ file, before, after }) => ({ file, from: before, to: after })));
    const kept = ids.length > 1 && (turn.files.length || turn.incomplete) ? incomplete(SHARED) : turn;
    for (const id of ids) {
      const edit = this.edits.get(id);
      if (!edit || !isPinnedNote(edit)) continue;
      const fits = this.records.size(id, kept) <= MAX_WROTE;
      if (inRound(edit) && edit.versions.turn) {
        // A turn of a note's versions goes alone. What a build wrote is that version's, the one it is to be;
        // an agent that put the code back left it as it was before the note, which the records of the versions hold.
        if (edit.versions.turn === 'build') this.records.setVersion(id, edit.versions.list.length + 1, { wrote: fits ? kept : incomplete(TOO_MUCH) });
        continue;
      }
      const turns = [...this.records.of(id), kept];
      this.records.set(id, fits ? turns : [...turns.slice(0, -1), incomplete(TOO_MUCH)]);
    }
  }

  /**
   * Carries the places of the elements that notes are pinned to across a change of their files that the hub knows
   * whole (`carry.ts`), so that the page finds each element by them, also when the agent gave it other words, and an
   * agent is pointed at where it is now. A note whose places are not all certain keeps the ones it had.
   */
  private carryPlaces(changes: FileChange[]): void {
    const changed = new Map(changes.filter((change) => change.from !== change.to).map((change) => [change.file, change]));
    if (!changed.size) return;
    let moved = false;
    for (const edit of this.edits.values()) {
      if (!isPinnedNote(edit)) continue;
      const { parent, callers } = edit.target;
      const was = parent ? [parent, ...callers] : callers;
      const carried = carryStamps(was, changed);
      if (!carried || carried.every((stamp, index) => stamp === was[index])) continue;
      edit.target = { ...edit.target, ...(parent ? { parent: carried[0], callers: carried.slice(1) } : { callers: carried }) };
      moved = true;
    }
    if (moved) this.changed();
  }

  /**
   * Keeps what the hub's own agent replaced in the code while it had these notes: every replacement, in order,
   * also those of a run that put the code back and did not get to its end. Taken back one by one, the last
   * first, they always lead to the code as it was before the note.
   */
  addMade(ids: string[], made: Made[]): void {
    if (!made.length) return;
    const short = (text: string | undefined): string | undefined => (text !== undefined && text.length <= MAX_MADE_TEXT ? text : undefined);
    const kept = made.map((one) => {
      const from = short(one.from);
      const to = short(one.to);
      // Half of a replacement says nothing about what to put back.
      const whole = one.from !== undefined && from !== undefined && to !== undefined;
      return { file: one.file, ...(whole ? { from, to } : {}), ...(one.all ? { all: true } : {}), ...(one.shared ? { shared: true } : {}) };
    });
    for (const id of ids) {
      const edit = this.edits.get(id);
      if (!edit || !isPinnedNote(edit)) continue;
      const log = this.made.get(id) ?? { list: [] };
      log.list.push(...kept);
      // A list that lost its start no longer leads all the way back, and says so.
      if (log.list.length > MAX_MADE) Object.assign(log, { list: log.list.slice(-MAX_MADE), partial: true });
      this.made.set(id, log);
    }
    this.changed();
  }

  /** Says that more may have been replaced for a note than its record holds. */
  private markPartial(id: string): void {
    this.made.set(id, { list: this.made.get(id)?.list ?? [], partial: true });
  }

  /** What the hub knows of what was replaced in the code for a note so far. */
  madeFor(id: string): MadeLog | undefined {
    return this.made.get(id);
  }

  // ---- Versions of a note ----
  //
  // An agent builds one version in the code and reports it with a line that says what it is. The page takes
  // its picture (`seeVersion`), and the hub takes the version out of the code again from what its own agent
  // wrote for it (`restore.ts`), then hands the note on for the next one. When the hub is not certain it can,
  // as for a version an agent of the person's own built, an agent puts the code back in a turn of its own.
  // When the last is out the note has landed and its versions are ready: the code is as it was, and the person
  // compares the pictures. Whatever ends a round early, the code is put back before anything else is done with
  // the note (`dirty`).
  //
  // A version the hub keeps whole can be tried: the hub puts its code in (`tryVersion`), only one at a time,
  // and takes it out again when the person flips to another, keeps the original, hides the editor or leaves
  // the page, or when the hub stops; a hub that was killed takes it out when it starts again (`leftLive`).
  // "Use this one" leaves it in (`useVersion`). Whenever the hub cannot take a version out, it writes nothing,
  // and the note says which version is in the code and why; an agent puts it back when the person asks.

  /** What an agent is to do next with a note's versions: put the code back, or build the next one. */
  private nextTurn(edit: Edit): Versions['turn'] {
    const versions = edit.versions;
    if (!versions || versions.chosen) return undefined;
    if (versions.dirty) return 'back';
    return !versions.stopped && versions.list.length < versions.count ? 'build' : undefined;
  }

  /**
   * Moves a note's versions on, once no agent has the note and the page is not to take a picture:
   * to the next turn for an agent (`sent`), or to being ready to compare (`landed`), or to nothing to compare (`failed`).
   */
  private goOn(edit: Edit & { versions: Versions }): void {
    const versions = edit.versions;
    versions.waiting = undefined;
    versions.turn = undefined;
    edit.updatedAt = Date.now();
    edit.confirmedBy = undefined;
    if (this.nextTurn(edit)) {
      edit.status = 'sent';
      edit.result = undefined;
      return;
    }
    const list = versions.list.map((version, index) => {
      const why = notOffered(version);
      return `${index + 1}. ${version.says}${why ? ` (${why})` : ''}`;
    });
    if (versions.list.some((version) => !notOffered(version))) {
      edit.status = 'landed';
      edit.confirmedBy = 'agent';
      // What the agent made, as the conversation remembers it once the person answers.
      edit.result = `Versions to compare, each put back since: ${list.join(' ')}`;
      return;
    }
    edit.status = 'failed';
    const why =
      versions.stopped ??
      (versions.list.every((version) => version.seen === 'same')
        ? 'None of the versions looked any different on the page.'
        : 'No page took a picture of the versions, so there is nothing to compare.');
    edit.result = `${why} The code is as it was.`;
  }

  /** Stops building versions of a note. What may be in the code is put back first, by an agent; what was pictured is kept. */
  private stopRound(edit: Edit & { versions: Versions }, why: string): void {
    const versions = edit.versions;
    versions.stopped ??= why;
    edit.updatedAt = Date.now();
    // The page is about to take the picture of what the code holds. It is put back after that.
    if (edit.status === 'working' && versions.waiting && !this.taken.has(edit.id)) return;
    // What a build that did not get to its end wrote is taken out by the hub, when it keeps that whole.
    if (versions.dirty && !versions.waiting && !versions.live) {
      const number = versions.list.length + 1;
      this.takeOutBuilt(edit, number);
      this.records.setVersion(edit.id, number, null);
    }
    if (!versions.list.length && !versions.dirty) {
      // Nothing was made: like any edit taken back, the note waits on the page again, or stands as it was answered.
      versions.stopped = undefined;
      versions.turn = undefined;
      this.backOff(edit);
      return;
    }
    this.answered.delete(edit.id);
    this.goOn(edit);
  }

  /** Which agent is in the middle of a turn of a note's versions. */
  roundHolder(id: string): string | undefined {
    const edit = this.edits.get(id);
    return edit && inRound(edit) ? this.taken.get(id) : undefined;
  }

  /**
   * The person chose one of a note's versions. The hub leaves it in the code, exactly as it was tried, or puts it in
   * from what it keeps; when it is not certain it can, an agent builds it again, for good. Either way the note then
   * goes on like any other, to be answered, resolved or rejected.
   */
  useVersion(id: string, number: number): Edit | null {
    const edit = this.edits.get(id);
    if (!edit || !inRound(edit) || withAgent(edit)) return null;
    const versions = edit.versions;
    const version = versions.list[number - 1];
    // A version still in the code that the hub could not take out may be kept as well: it is what the code holds.
    const ready = edit.status === 'landed' || (edit.status === 'failed' && versions.live === number);
    if (!ready || version?.seen !== 'shown') return null;
    if (versions.live && versions.live !== number && !this.takeOutLive(edit)) return edit;
    if (!versions.live && versions.dirty) return null;
    const kept = this.swappable(this.records.version(id, number));
    let files: string[] | null = null;
    let why: string | undefined;
    if (versions.live === number) {
      files = typeof kept === 'string' ? [] : kept.wrote.files.map((one) => one.file);
    } else if (typeof kept === 'string' || this.agentAtWork()) {
      why = typeof kept === 'string' ? kept : AGENT_AT_WORK;
    } else {
      const done = this.writeTurn(planAgain(kept.wrote), edit, `put version ${number} of a note in, which the person chose to use`);
      if (done.ok) files = done.files;
      else why = done.why;
    }
    const tried = versions.live === number;
    // A version the hub could not take out is kept as the code holds it now, which may differ from what was tried.
    const stuck = tried && edit.status === 'failed';
    this.endWatch(id);
    this.turnOver(edit);
    edit.note = `Use version ${number}: ${version.says}`;
    edit.undo = undefined;
    if (!files) {
      // The one turn that is told about the versions once one was chosen: after it, the note is like any other.
      Object.assign(versions, { chosen: number, turn: 'use', live: undefined, liveIn: undefined, refused: undefined });
      this.handOver(edit, why);
      this.changed();
      return edit;
    }
    Object.assign(versions, { ...OUT_OF_CODE, chosen: number, turn: undefined });
    this.wroteItself(
      edit,
      stuck
        ? `Last Word left the code as it is now, with version ${number} in it.`
        : tried
          ? `Last Word left version ${number} in the code, as it was tried${files.length ? `: ${listOf(files)}` : ''}.`
          : `Last Word put version ${number} in the code${files.length ? `: ${listOf(files)}` : ''}.`,
    );
    // From here the note is like any other: a rejection puts back what this version wrote, from its record.
    if (typeof kept !== 'string') this.made.set(id, madeOf(kept.made));
    this.records.endVersions(id, typeof kept !== 'string' ? kept.wrote : undefined);
    this.save();
    this.log('done', tried ? `Kept version ${number} in the code.` : `Put version ${number} in the code: ${listOf(files)}.`);
    this.changed();
    return edit;
  }

  /**
   * The page looked at the version of a note that the code holds: it took its picture, saw it look exactly as the
   * element did before, or did not find the element. The note then goes on: the version is put back.
   */
  seeVersion(id: string, number: number, seen: { look?: Look; same?: boolean }): boolean {
    const edit = this.edits.get(id);
    if (!edit || !inRound(edit) || edit.status !== 'working' || edit.versions.waiting !== number) return false;
    const how: Version['seen'] = seen.look ? 'shown' : seen.same ? 'same' : 'unseen';
    if (seen.look && !this.writeLook(this.lookFile(id, number), seen.look)) return false;
    this.pictured(edit, how);
    return true;
  }

  private pictured(edit: Edit & { versions: Versions }, how: NonNullable<Version['seen']>): void {
    const versions = edit.versions;
    const number = versions.waiting ?? 0;
    this.stopWatch(edit.id);
    versions.list[number - 1] = { ...versions.list[number - 1], seen: how, at: Date.now() };
    // Without a page there will be no picture of the next one either.
    if (how === 'unseen') versions.stopped ??= `No page took a picture of version ${number}, so no more were made. Keep the page open while versions are made.`;
    // Pictured, it is taken out again: by the hub when it is certain, or else by an agent in the next turn.
    this.takeOutBuilt(edit, number);
    this.goOn(edit);
    this.changed();
  }

  /**
   * Takes out of the code what the build of version `number` wrote, when the hub keeps that whole: the code is then
   * as it was before the note, and nothing is left to put back. Says whether it did.
   */
  private takeOutBuilt(edit: Edit & { versions: Versions }, number: number): boolean {
    const kept = this.swappable(this.records.version(edit.id, number));
    if (typeof kept === 'string') return false;
    const done = this.writeTurn(planBack([kept.wrote]), edit, `took version ${number} of a note out again, once the page had its picture`);
    if (!done.ok) {
      edit.versions.refused = done.why;
      this.log('failed', `Version ${number} goes back through the agent: Last Word was not certain it could take it out of the code itself.`);
      return false;
    }
    edit.versions.dirty = undefined;
    edit.versions.refused = undefined;
    this.made.delete(edit.id);
    return true;
  }

  /** The record of a version, when the hub may write from it; otherwise why not, in the dev server's words. */
  private swappable(kept: VersionKept | null): VersionKept | string {
    if (!this.options.direct) return WRITES_NOTHING;
    if (!kept) return NO_RECORD;
    return notComplete(kept.wrote) ?? kept;
  }

  /**
   * Writes a plan into the code, and has the store look at the code afresh after it. `did` says what the write is
   * for a note, for the agents that saw the code before it (`selfWrites`).
   */
  private writeTurn(plan: ReturnType<typeof planBack>, edit: Edit, did: string): Restored {
    if ('why' in plan) return { ok: false, why: plan.why };
    const done = writePlan(this.root, plan);
    if (done.ok) {
      this.index.refresh(true);
      this.carryPlaces(plan.changes);
      const note = (edit.thread?.findLast((turn) => turn.by === 'person' && turn.text)?.text ?? edit.note ?? '').slice(0, MAX_SELF_NOTE);
      for (const file of done.files) this.selfWrites.push({ number: ++this.selfWritten, file, did, note });
      this.selfWrites = this.selfWrites.slice(-MAX_SELF_WRITES);
    }
    return done;
  }

  /** Whether an agent is at work on any edit: then the hub puts no version in, since it could change the same files. */
  private agentAtWork(): boolean {
    return [...this.edits.values()].some((edit) => edit.status === 'working');
  }

  /**
   * Puts version `number` of a note in the code for the person to try, from what the hub keeps of it, taking out the
   * one that is in it first; 0 only takes that out, or forgets why the last one asked for was not put in. `tab` and
   * `page` say which page tries it: the trial ends when that page is gone. Returns the note, which says what came of
   * it, or null when its versions are not to compare.
   */
  tryVersion(id: string, number: number, tab = '', page = ''): Edit | null {
    const edit = this.edits.get(id);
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
        this.changed();
      }
      return edit;
    }
    if (versions.dirty || versions.list[number - 1]?.seen !== 'shown') return null;
    const kept = this.swappable(this.records.version(id, number));
    if (typeof kept === 'string' || this.agentAtWork()) {
      versions.refused = typeof kept === 'string' ? kept : AGENT_AT_WORK;
      this.changed();
      return edit;
    }
    // Said on disk before the code changes: a hub killed a moment later finds the version and takes it out.
    Object.assign(versions, { live: number, liveIn: tab || undefined, dirty: true, refused: undefined });
    this.save();
    const done = this.writeTurn(planAgain(kept.wrote), edit, `put version ${number} of a note in, for the person to try`);
    if (!done.ok) {
      Object.assign(versions, { ...OUT_OF_CODE, refused: done.why });
      this.save();
      this.log('failed', `Version ${number} was not put in the code to try: Last Word was not certain it could.`);
      this.changed();
      return edit;
    }
    // What leads from the code now back to how it was before the note, for an agent that is to put it back.
    this.made.set(id, madeOf(kept.made));
    this.watchTrial(edit, tab, page);
    this.log('done', `Put version ${number} in the code to try: ${listOf(done.files)}.`);
    this.changed();
    return edit;
  }

  /**
   * Takes the version a note's code holds for a trial out again. When the hub cannot do that with certainty it writes
   * nothing, and the note says which version is still in the code and why: it waits for an agent to put the code back.
   * Says whether the version is out.
   */
  private takeOutLive(edit: Edit & { versions: Versions }): boolean {
    const versions = edit.versions;
    const number = versions.live;
    if (!number) return true;
    this.endWatch(edit.id);
    const kept = this.swappable(this.records.version(edit.id, number));
    const done = typeof kept === 'string' ? ({ ok: false, why: kept } as const) : this.writeTurn(planBack([kept.wrote]), edit, `took version ${number} of a note out again, after the person tried it`);
    if (done.ok) {
      Object.assign(versions, OUT_OF_CODE);
      this.made.delete(edit.id);
      // A version that was stuck in the code and is out now leaves the versions ready to compare again.
      if (edit.status === 'failed') this.goOn(edit);
      this.log('done', `Took version ${number} out of the code: ${listOf(done.files)} ${done.files.length === 1 ? 'is' : 'are'} as before the note.`);
    } else this.stuck(edit, number, done.why);
    edit.updatedAt = Date.now();
    this.save();
    this.changed();
    return done.ok;
  }

  /** A version is in the code and the hub could not take it out: the note says so, and an agent puts it back when asked. */
  private stuck(edit: Edit & { versions: Versions }, number: number, why: string): void {
    Object.assign(edit.versions, { live: number, liveIn: undefined, dirty: true, refused: why });
    edit.status = 'failed';
    edit.result = `Version ${number} is still in the code.`;
    this.log('failed', `Version ${number} is still in the code: Last Word was not certain it could take it out.`);
  }

  /**
   * Takes out a version that a hub which was stopped without warning left in the code: only when every file is as
   * the hub put it in, and not at all when nothing of it is there. Anything else is not the hub's to touch: the
   * note says which file changed.
   */
  private leftLive(edit: Edit & { versions: Versions }): void {
    const number = edit.versions.live!;
    const kept = this.records.version(edit.id, number);
    const where = kept && !kept.wrote.incomplete ? standing(this.root, kept.wrote) : null;
    if (where?.at === 'before') {
      // The hub stopped before the version was in, or after it was out again.
      Object.assign(edit.versions, { live: undefined, liveIn: undefined, dirty: undefined });
      this.changed();
      return;
    }
    if (where?.at === 'neither') {
      this.stuck(edit, number, since(where.file));
      this.save();
      this.changed();
      return;
    }
    if (this.takeOutLive(edit)) this.log('done', `Version ${number} was still in the code when the dev server stopped. It was taken out.`);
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
      const edit = this.edits.get(id);
      if (edit && inRound(edit) && edit.versions.live && !this.tabs.get(trial.tab)?.open) this.takeOutLive(edit);
    }, TRIAL_GONE_MS);
    trial.timer.unref();
  }

  private endWatch(id: string): void {
    clearTimeout(this.trials.get(id)?.timer);
    this.trials.delete(id);
  }

  /**
   * Leaves the code as it was before every note when the hub stops: a version being tried is taken out.
   * Called on the way down; a hub that is killed does it when it starts again.
   */
  close(): void {
    for (const edit of this.edits.values()) if (inRound(edit) && edit.versions.live && edit.status === 'landed') this.takeOutLive(edit);
    for (const id of [...this.trials.keys()]) this.endWatch(id);
    for (const id of [...this.pictureTimers.keys()]) this.stopWatch(id);
  }

  /**
   * The person keeps the original: a version being tried is taken out, and the versions go with the note. A note
   * whose code may still hold a version stays until that is put back. Returns whether the note is gone.
   */
  keepOriginal(id: string): boolean {
    const edit = this.edits.get(id);
    if (!edit || !inRound(edit) || withAgent(edit)) return false;
    if (edit.versions.live && !this.takeOutLive(edit)) return false;
    if (holdsVersion(edit)) return false;
    this.dropEdit(id);
    this.log('done', 'Kept the original. The versions are gone.');
    this.changed();
    return true;
  }

  /**
   * Waits for the page to look at the version a note's code holds, and goes on without it when no page does: in a
   * while, or soon when no page is open. Waited for again whenever the first page opens or the last one closes.
   */
  private awaitPicture(edit: Edit): void {
    this.stopWatch(edit.id);
    const number = edit.versions?.waiting;
    if (!number || edit.status !== 'working') return;
    const giveUp = (): void => {
      const now = this.edits.get(edit.id);
      if (now && inRound(now) && now.versions.waiting === number && now.status === 'working') this.pictured(now, 'unseen');
    };
    this.pictureTimers.set(edit.id, setTimeout(giveUp, this.pages ? PICTURE_MS : NO_PAGE_MS).unref());
  }

  private stopWatch(id: string): void {
    clearTimeout(this.pictureTimers.get(id));
    this.pictureTimers.delete(id);
  }

  /**
   * A page opened or closed its stream of the state. `tab` names the tab it is in, which stays the same when the page
   * is loaded again, and `page` its path. A tab that comes back on the page that tries a version goes on with the
   * trial; one that comes back on another page has left it, and one that stays gone has closed it.
   */
  pageLinked(open: boolean, tab = '', page = ''): void {
    const had = this.pages;
    this.pages = Math.max(0, this.pages + (open ? 1 : -1));
    if (tab) {
      const now = this.tabs.get(tab) ?? { open: 0, page };
      now.open = Math.max(0, now.open + (open ? 1 : -1));
      if (open) now.page = page;
      if (now.open) this.tabs.set(tab, now);
      else this.tabs.delete(tab);
      for (const [id, trial] of [...this.trials]) {
        if (trial.tab !== tab) continue;
        const edit = this.edits.get(id);
        if (!edit || !inRound(edit)) continue;
        if (!open && !now.open) this.trialGone(id);
        else if (open && page !== trial.page) this.takeOutLive(edit);
        else if (open) {
          clearTimeout(trial.timer);
          trial.timer = undefined;
        }
      }
    }
    if (!had === !this.pages) return;
    for (const edit of this.edits.values()) if (edit.versions?.waiting) this.awaitPicture(edit);
  }

  /**
   * Waits until the page has looked at the version of a note that the code holds, or the hub gave up on it, and says
   * how it was seen; null when the note holds none that waits for a picture. What an agent of the person's own hears
   * when it reports a version.
   */
  versionSeen(id: string): Promise<Version['seen'] | null> {
    const number = this.edits.get(id)?.versions?.waiting;
    if (!number) return Promise.resolve(null);
    const seen = (): Version['seen'] | null => {
      const versions = this.edits.get(id)?.versions;
      if (!versions || versions.waiting === number) return versions ? null : 'unseen';
      return versions.list[number - 1]?.seen ?? 'unseen';
    };
    return new Promise((done) => {
      const check = (): void => {
        const how = seen();
        if (!how) return;
        this.off('change', check);
        done(how);
      };
      this.on('change', check);
      check();
    });
  }

  /**
   * Sends edits on their way. A retyped text whose place in the code is certain is written
   * there at once, when the store may do that; everything else is handed to the agent.
   * Returns how many were sent.
   */
  send(ids?: string[]): number {
    return this.sendWith(ids);
  }

  /** `send`, with when the page's stamps last named the code, for the edits that are written directly. */
  private sendWith(ids?: string[], stampsFrom?: number): number {
    let count = 0;
    const certain: Edit[] = [];
    const only = ids && new Set(ids);
    for (const edit of this.edits.values()) {
      if (edit.status !== 'pending' && edit.status !== 'failed' && edit.status !== 'mismatch') continue;
      if (only && !only.has(edit.id)) continue;
      count++;
      // Only a retyped text sent for the first time may be written directly. An edit that did not hold
      // the first time needs someone who can look around: the agent.
      if (edit.status === 'pending' && edit.kind !== 'note') {
        if (!this.options.direct) {
          // With nothing written directly at all, the person chose that, and the activity need not say it each time.
          edit.notWritten = WRITES_NOTHING;
          this.handOver(edit);
        } else if (edit.kind === 'text') {
          certain.push(edit);
        } else {
          // Words retyped across several texts are never written directly.
          this.handOver(edit, ACROSS_TEXTS);
        }
      } else if (edit.direct && edit.status === 'mismatch') {
        this.takeBack(edit);
        this.handOver(edit, NOT_SHOWN);
      } else {
        // Versions sent again after they came to nothing are made anew. One that may be in the code is put back first,
        // and the round ends with what was pictured.
        if (inRound(edit) && edit.status === 'failed' && !holdsVersion(edit)) {
          edit.versions = newRound(edit.versions);
          this.records.endVersions(edit.id);
        }
        this.handOver(edit);
      }
    }
    if (certain.length) this.writeAll(certain, stampsFrom);
    if (count) this.changed();
    return count;
  }

  /**
   * Undoes what was written for an edit that the page never showed, before an agent
   * looks for the place the page really gets the text from.
   */
  private takeBack(edit: Edit): void {
    const place = this.wrote.get(edit.id) ?? 'the code';
    this.index.refresh(true);
    const back = writeDirect(this.index, { ...edit, before: edit.after, after: edit.before });
    this.wrote.delete(edit.id);
    edit.result = back.written
      ? `Last Word wrote this into ${place} by itself, but the page did not change, so that was put back. The page gets this text from somewhere else.`
      : `Last Word wrote this into ${place} by itself, but the page did not change. The new text is still there, and the page gets its text from somewhere else.`;
  }

  /**
   * Gives an edit to the agent. `notWritten` is why the dev server did not write a retyped text itself,
   * when it tried: the person is told it, on the change and in the activity.
   */
  private handOver(edit: Edit, notWritten?: string): void {
    if (notWritten) {
      edit.notWritten = notWritten;
      this.log('handed', handedLine(edit));
    }
    // An agent that tries again should know what went wrong the first time.
    edit.previous = edit.status === 'pending' ? undefined : edit.result;
    edit.status = 'sent';
    edit.result = undefined;
    edit.confirmedBy = undefined;
    edit.direct = undefined;
    edit.stopped = undefined;
    edit.updatedAt = Date.now();
    this.countForCheck(edit);
    // A message about the page is part of the conversation the person follows.
    if (isPageMessage(edit)) this.log('person', edit.note ?? '');
  }

  /** The local packages the project uses, as they are now. Read only when a place is found by its words alone. */
  private packagesAround(): ProjectIndex[] {
    const folders = linkedPackages(this.root);
    for (const folder of this.packages.keys()) if (!folders.includes(folder)) this.packages.delete(folder);
    return folders.map((folder) => {
      const index = this.packages.get(folder) ?? new ProjectIndex(folder, NOT_THE_SOURCE);
      this.packages.set(folder, index);
      index.refresh(true);
      return index;
    });
  }

  /**
   * Writes each text into its file, last place in a file first, so the places before it stay where the page said.
   * `stampsFrom` is for an edit that puts another back: see `revert`.
   */
  private writeAll(edits: Edit[], stampsFrom?: number): void {
    this.index.refresh(true);
    let around: ProjectIndex[] | undefined;
    const outside = (): ProjectIndex[] => (around ??= this.packagesAround());
    const placed = edits.map((edit) => {
      const place = placeFor(this.index, edit, outside, stampsFrom);
      if ('why' in place) return { edit, place: null, file: '', start: -1, why: place.why };
      return { edit, place, file: place.source.file, start: place.source.start, why: '' };
    });
    placed.sort((a, b) => (a.file === b.file ? b.start - a.start : a.file < b.file ? -1 : 1));
    // Each is written where it was placed: placing it again after the others were written would
    // read the page's stamps against code they no longer describe.
    for (const { edit, place, why } of placed) {
      const done = place ? writeDirect(this.index, edit, place) : null;
      if (!done?.written) {
        this.handOver(edit, done?.why ?? why);
        continue;
      }
      this.wrote.set(edit.id, `${done.file}, line ${done.line}`);
      edit.status = 'landed';
      edit.confirmedBy = 'source';
      edit.direct = true;
      edit.notWritten = undefined;
      edit.result = undefined;
      edit.previous = undefined;
      edit.updatedAt = Date.now();
      this.countsAtSend.delete(edit.id);
    }
  }

  /**
   * The page reports what it shows for an edit once the code has changed.
   * `unchanged` says the element is as it was, whatever its words: an edit
   * that only changes formatting reads the same before and after.
   */
  observe(id: string, shows: string, unchanged = false): void {
    const edit = this.edits.get(id);
    if (!edit || !inCode(edit)) return;
    // A Markdown renderer may curl the quotes it is given: the page then shows the new text in its own typography.
    const reads = (text: string): string => foldTypography(normalizeText(text));
    const matches = !unchanged && reads(shows) === reads(edit.after);
    if (matches) {
      if (edit.status === 'landed' && edit.confirmedBy === 'page') return;
      edit.status = 'landed';
      edit.confirmedBy = 'page';
    } else if (edit.status === 'working') {
      return;
    } else {
      edit.status = 'mismatch';
      const same = unchanged || normalizeText(shows) === normalizeText(edit.before);
      const done = edit.direct ? 'This was written into the code' : 'The agent reported this as done';
      edit.result = same ? `${done}, but the page did not change.` : `${done}, but the page shows "${shows}".`;
    }
    edit.updatedAt = Date.now();
    this.changed();
  }

  /** Creates and sends an edit that puts a landed edit's old text back. */
  revert(id: string, newId: string): Edit | null {
    const edit = this.edits.get(id);
    if (!edit || (edit.status !== 'landed' && edit.status !== 'applied' && edit.status !== 'mismatch')) return null;
    const now = Date.now();
    const reverse: Edit = {
      ...edit,
      id: newId,
      before: edit.after,
      after: edit.before,
      beforeHtml: edit.afterHtml,
      afterHtml: edit.beforeHtml,
      resolution: undefined,
      ...UNSENT,
      reverts: edit.id,
      createdAt: now,
      updatedAt: now,
    };
    this.dropEdit(id);
    this.edits.set(reverse.id, reverse);
    // The page's stamps the reverse keeps are those of the edit it puts back: they last named the code when
    // that one was made, or, for a text Last Word wrote itself into a place it followed the code to, when it
    // landed, since such a write left every element where it was. What an agent did may have moved anything.
    this.sendWith([reverse.id], edit.direct ? edit.updatedAt : edit.createdAt);
    return reverse;
  }

  saveVariation(request: VariationRequest): VariationRequest {
    const saved: VariationRequest = { ...request, status: 'waiting', options: [], createdAt: Date.now() };
    this.variations.set(saved.id, saved);
    // They are kept until the person picks one or turns them down. The oldest give way to new ones.
    const kept = [...this.variations.values()].sort((a, b) => a.createdAt - b.createdAt);
    for (const old of kept.slice(0, Math.max(0, kept.length - MAX_VARIATIONS))) {
      if (old.status === 'working') continue;
      this.variations.delete(old.id);
      this.taken.delete(old.id);
    }
    this.changed();
    return saved;
  }

  removeVariation(id: string): void {
    this.taken.delete(id);
    if (this.variations.delete(id)) this.changed();
  }

  // ---- The agent ----

  agentSeen(id: string): void {
    const known = this.agents.has(id);
    this.agents.set(id, Date.now());
    if (!known) this.emit('change');
  }

  /** A bridge opened or closed a connection it keeps open. An agent with one is present. */
  agentLinked(id: string, open: boolean): void {
    const count = (this.links.get(id) ?? 0) + (open ? 1 : -1);
    if (count > 0) this.links.set(id, count);
    else this.links.delete(id);
    // A connection that closes after the bridge said goodbye must not bring the agent back.
    if (open || this.agents.has(id)) this.agentSeen(id);
  }

  /** The bridge said goodbye: its agent's session is over. */
  agentGone(id: string): void {
    if (!this.agents.has(id) && !this.waiting.has(id)) return;
    this.forget(id);
    this.changed();
  }

  /** A bridge that wakes its agent when edits are sent. */
  agentWakes(id: string): void {
    this.wakers.add(id);
  }

  /** Whether an agent still has an edit in hand, and is at work on it: the person may have taken it back since. */
  holds(agent: string, id: string): boolean {
    return this.taken.get(id) === agent && this.edits.get(id)?.status === 'working';
  }

  /** Puts back what an agent took and will not finish, without the agent itself having left. */
  giveBack(id: string): void {
    this.returnTaken(id);
    this.changed();
  }

  /**
   * Looks in the code for the edits an agent has in hand, while it is still at work.
   * One that is found there has landed; the agent's report later does not undo that.
   */
  confirmTaken(id: string): void {
    const held = [...this.taken].filter(([, agent]) => agent === id).map(([item]) => this.edits.get(item));
    // Only a retyped text can be found in the code; reading the project again is of no use without one.
    if (!held.some((edit) => edit?.status === 'working' && edit.kind === 'text')) return;
    let landed = false;
    this.index.refresh(true);
    for (const edit of held) {
      if (edit?.status !== 'working' || !this.confirmedInSource(edit)) continue;
      edit.status = 'landed';
      edit.confirmedBy = 'source';
      edit.updatedAt = Date.now();
      landed = true;
    }
    if (landed) this.changed();
  }

  setWaiting(id: string, waiting: boolean): void {
    const before = this.presence().waiting;
    if (waiting) this.waiting.add(id);
    else this.waiting.delete(id);
    this.agents.set(id, Date.now());
    if (before !== this.presence().waiting) this.emit('change');
  }

  private forget(id: string): void {
    this.agents.delete(id);
    this.links.delete(id);
    this.waiting.delete(id);
    this.wakers.delete(id);
    this.returnTaken(id);
  }

  private returnTaken(id: string): void {
    for (const [item, agent] of this.taken) {
      if (agent !== id) continue;
      this.taken.delete(item);
      const edit = this.edits.get(item);
      if (edit?.status === 'working') {
        edit.status = 'sent';
        edit.updatedAt = Date.now();
      }
      const request = this.variations.get(item);
      if (request?.status === 'working') request.status = 'waiting';
    }
  }

  /**
   * Whether anything is waiting for an agent. For an agent that asks for work, that
   * includes what it took before and never reported: it would not ask if it were still
   * on it. The person turned its change down, or stopped it, or the answer never reached it.
   */
  hasWork(asking?: string): boolean {
    if (this.offered(asking).length) return true;
    for (const request of this.variations.values()) if (request.status === 'waiting' || this.leftBy(asking, request)) return true;
    return false;
  }

  private leftBy(agent: string | undefined, item: { id: string; status: string }): boolean {
    return agent !== undefined && item.status === 'working' && this.taken.get(item.id) === agent;
  }

  /**
   * The edits an agent can be handed now: those sent, and what it took before and left unreported. A turn of a
   * note's versions goes alone, so that what is replaced in it is that note's. While a version may be in the code,
   * nothing else goes: what another change did there could not be told apart from it when it is put back.
   */
  private offered(agent?: string): Edit[] {
    const all = [...this.edits.values()];
    const open = (edit: Edit): boolean => edit.status === 'sent' || this.leftBy(agent, edit);
    const holding = all.find((edit) => holdsVersion(edit) && withAgent(edit));
    if (holding) return open(holding) ? [holding] : [];
    // While a version is tried, the code is the hub's to take it out of again: other work waits until the trial ends.
    if (all.some((edit) => edit.versions?.live && !withAgent(edit) && edit.status === 'landed')) return [];
    const ready = all.filter(open);
    if (ready[0] && inRound(ready[0])) return [ready[0]];
    return ready.filter((edit) => !inRound(edit));
  }

  /** How much is waiting for an agent to take. */
  waitingWork(): { edits: number; variations: number } {
    let variations = 0;
    for (const request of this.variations.values()) if (request.status === 'waiting') variations++;
    return { edits: this.offered().length, variations };
  }

  /**
   * Takes back what an agent had in hand, so it waits on the page again, unsent.
   * A message about the page is not a change that waits there: taken back, it is over.
   * `wrote` are the files the agent changed before it was stopped, as far as the hub knows: a note the code was
   * changed for does not wait unsent as if nothing had happened (`stoppedWith`).
   * Says how many edits wait on the page again, and how many notes stand answered with what is in the code.
   */
  recallTaken(agent: string, wrote: string[] = []): { back: number; kept: number } {
    let back = 0;
    let kept = 0;
    for (const [item, holder] of [...this.taken]) {
      if (holder !== agent) continue;
      this.taken.delete(item);
      const edit = this.edits.get(item);
      if (edit?.status !== 'working') continue;
      this.countsAtSend.delete(item);
      if (isPageMessage(edit)) {
        this.dropEdit(item);
        continue;
      }
      if (inRound(edit)) {
        this.stopRound(edit, STOPPED);
        continue;
      }
      if (wrote.length && isPinnedNote(edit)) {
        this.stoppedWith(edit, wrote);
        kept++;
        continue;
      }
      this.backOff(edit);
      // An answer to a note that was taken back does not wait on the page: the note stands as it was answered.
      if (this.edits.get(item)?.status === 'pending') back++;
    }
    this.changed();
    return { back, kept };
  }

  /**
   * A note whose run the person stopped after the agent had changed the code for it. Sent again as if nothing had
   * happened, it would hide what is in the code. So it stands answered, by Last Word, which says the agent was
   * stopped and names what it changed: the person resolves it, rejects it, which puts back all that was changed for
   * the note as any rejection does, or answers it. What was asked, this time and before, stays in its history.
   */
  private stoppedWith(edit: Edit, files: string[]): void {
    this.answered.delete(edit.id);
    Object.assign(edit, {
      status: 'landed',
      confirmedBy: undefined,
      direct: undefined,
      stopped: true,
      // A rejection that was stopped half way can be turned down again: the code holds part of each.
      undo: undefined,
      previous: undefined,
      notWritten: undefined,
      result: `You stopped the agent before it was done. What it had changed is in the code: ${listOf(files)}.`,
      updatedAt: Date.now(),
    } satisfies Partial<Edit>);
  }

  /**
   * Gives the agent everything that is waiting, and what it left unreported, and marks it as being worked on.
   * `only` narrows that to edits or to requests for variations, and `limit` to so many of them.
   * `leftToo` false leaves out what the agent took before: an agent that knows what it has in hand
   * would otherwise be given the same thing twice and do it twice.
   */
  takeWork(agent: string, only?: 'edits' | 'variations', limit = Infinity, leftToo = true): AgentWork {
    const work: AgentWork = { edits: [], variations: [], root: this.root };
    const again: string[] = [];
    let fresh = false;
    // Edits and requests for wordings are taken alike; each waits under its own status.
    const take = <T extends Edit | VariationRequest>(items: Iterable<T>, into: T[], waits: T['status'], start: (item: T) => void): void => {
      for (const item of items) {
        if (into.length >= limit) break;
        if (this.leftBy(agent, item)) {
          if (!leftToo) continue;
          again.push(item.id);
        } else if (item.status !== waits) continue;
        else {
          start(item);
          this.taken.set(item.id, agent);
          fresh = true;
        }
        into.push(item);
      }
    };
    if (only !== 'variations') {
      take(this.offered(agent), work.edits, 'sent', (edit) => {
        edit.status = 'working';
        edit.updatedAt = Date.now();
        if (inRound(edit)) {
          edit.versions.turn = this.nextTurn(edit);
          // From here until the code is as it was, it may hold part of a version.
          if (edit.versions.turn === 'build') edit.versions.dirty = true;
        }
        // What an agent of the person's own changes is not seen: from here on the hub cannot put the note back itself.
        if (agent !== OWN_AGENT) this.addWrote([edit.id], incomplete(OWN_ONLY));
      });
    }
    if (only !== 'edits') {
      take(this.variations.values(), work.variations, 'waiting', (request) => {
        request.status = 'working';
      });
    }
    if (again.length) work.again = again;
    const made = work.edits.filter((edit) => this.made.has(edit.id)).map((edit) => [edit.id, this.made.get(edit.id)!] as const);
    if (made.length) work.made = Object.fromEntries(made);
    if (work.edits.length) {
      // What Last Word changed itself since this agent's last turn. One whose last turn this hub does not know, as
      // after the dev server started again, may have read the code before: it is told all that is kept.
      const seen = this.writesSeen.get(agent) ?? 0;
      const since = this.selfWrites.filter((one) => one.number > seen).map(({ file, did, note }) => ({ file, did, note }));
      if (since.length) work.lastWord = since;
      this.writesSeen.set(agent, this.selfWritten);
    }
    if (fresh) this.changed();
    return work;
  }

  /**
   * Records what the agent did with each edit, then checks the source for the ones it applied.
   * `seen` says that the hub watched the agent work, as it does its own: what was replaced for a note is then
   * on record. Another agent's changes are not, and a record that misses some of them says so.
   */
  report(results: EditResult[], seen = false): Reported[] {
    this.index.refresh(true);
    const outcome = results.map((result): Reported => {
      const edit = this.edits.get(result.id);
      if (!edit) return { id: result.id, status: 'unknown' };
      const holder = this.taken.get(edit.id);
      this.taken.delete(edit.id);
      // Taken back by the person, or already finished: the report changes nothing.
      if (edit.status !== 'working' && edit.status !== 'sent' && edit.status !== 'landed') {
        return { id: edit.id, status: edit.status };
      }
      if (inRound(edit)) {
        // A turn of a note's versions counts only from the agent that has it: one that was stopped or that
        // the hub forgot is late, and what it did is put back with the next turn.
        const version = holder && edit.status === 'working' && edit.versions.turn ? this.reportTurn(edit, result, seen) : undefined;
        return { id: edit.id, status: edit.status, version };
      }
      // A note lands by a report alone: one that has landed was taken back from the agent, and stands as it was answered before.
      if (edit.kind === 'note' && edit.status === 'landed') return { id: edit.id, status: edit.status };
      if (isPageMessage(edit)) {
        // A message about the page lives on in the conversation, not in the list of changes.
        if (result.status === 'failed') this.log('failed', result.note || 'The agent could not do that.');
        else if (result.note) this.log('say', result.note);
        this.dropEdit(edit.id);
        return { id: edit.id, status: result.status === 'failed' ? ('failed' as const) : ('landed' as const) };
      }
      edit.result = result.note;
      edit.updatedAt = Date.now();
      if (edit.versions) edit.versions.turn = undefined;
      // Answered: there is no going back to how it stood before.
      this.answered.delete(edit.id);
      if (edit.kind === 'note') {
        // The code is as it was before the note, so there is nothing left to put back, and what was recorded for it shows what is gone.
        if (edit.undo && result.status !== 'failed') this.atBefore(edit);
        else if (!seen) {
          this.markPartial(edit.id);
          this.addWrote([edit.id], incomplete(OWN_ONLY));
        }
      }
      if (edit.status === 'landed') {
        // The page already showed the new text while the agent was still working.
      } else if (result.status === 'failed') {
        edit.status = 'failed';
      } else if (edit.kind === 'note') {
        // Nothing can check a request made in words: the agent's word is all there is.
        edit.status = 'landed';
        edit.confirmedBy = 'agent';
      } else if (this.confirmedInSource(edit)) {
        edit.status = 'landed';
        edit.confirmedBy = 'source';
      } else {
        edit.status = 'applied';
      }
      this.countsAtSend.delete(edit.id);
      return { id: edit.id, status: edit.status };
    });
    this.changed();
    return outcome;
  }

  /**
   * What an agent did with its turn on a note's versions. A version that was built is pictured by the page next;
   * code that was put back is as it was again. Says what comes next for the agent: another turn, or the versions
   * are ready; nothing while the page is to take a picture, or when the turn failed.
   */
  private reportTurn(edit: Edit & { versions: Versions }, result: EditResult, seen: boolean): Reported['version'] {
    const versions = edit.versions;
    const turn = versions.turn;
    versions.turn = undefined;
    edit.updatedAt = Date.now();
    this.answered.delete(edit.id);
    if (!seen) this.markPartial(edit.id);
    if (turn === 'build') {
      const number = versions.list.length + 1;
      if (result.status === 'applied') {
        const says = (result.note ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_SAYS);
        // Whether the hub can put this version in and take it out by itself: what its build wrote is kept whole.
        const kept = this.swappable(this.records.version(edit.id, number));
        versions.list.push({ says: says || `Version ${number}`, ...(typeof kept === 'string' ? { notKept: kept } : { kept: true }) });
        // What the agent replaced for it, for an agent that is to take it out when the hub cannot.
        if (typeof kept !== 'string') this.records.setVersion(edit.id, number, { ...kept, made: madeOf(this.made.get(edit.id)) });
        versions.waiting = versions.list.length;
        this.awaitPicture(edit);
        return undefined;
      }
      versions.stopped ??= `Version ${number} could not be built. ${result.note ?? ''}`.trim();
      // What the build wrote is taken out by the hub when it keeps that whole. An agent the hub watched, and that
      // replaced nothing, left the code as it was.
      if (!this.takeOutBuilt(edit, number) && seen && !this.made.get(edit.id)?.list.length) versions.dirty = undefined;
      this.records.setVersion(edit.id, number, null);
      return this.goOnAfter(edit);
    }
    if (result.status === 'failed') {
      edit.status = 'failed';
      edit.result = versions.live
        ? `Version ${versions.live} is still in the code: the agent could not put it back. ${result.note ?? ''}`.trim()
        : `The code may still hold one of the versions: it could not be put back. ${result.note ?? ''}`.trim();
      // Sent again, the note is put back and ends with what was pictured.
      if (!versions.live) versions.stopped ??= 'No more were made after a version could not be put back.';
      return undefined;
    }
    Object.assign(versions, OUT_OF_CODE);
    // The code is as it was before the note: nothing is left to put back.
    this.made.delete(edit.id);
    return this.goOnAfter(edit);
  }

  /** Moves a note's versions on after a turn, and says what comes next for the agent that reported it. */
  private goOnAfter(edit: Edit & { versions: Versions }): Reported['version'] {
    this.goOn(edit);
    return edit.status === 'sent' ? 'next' : edit.status === 'landed' ? 'ready' : undefined;
  }

  answerVariation(id: string, options: string[], failure?: string): boolean {
    const request = this.variations.get(id);
    if (!request) return false;
    this.taken.delete(id);
    request.options = options;
    request.status = failure ? 'failed' : 'done';
    request.result = failure;
    this.changed();
    return true;
  }

  // ---- Internals ----

  /**
   * Notes how often the code holds an edit's old and new words, before an agent changes it.
   * Only a retyped text is checked against the code that way (`confirmedInSource`).
   */
  private countForCheck(edit: Edit): void {
    if (edit.kind !== 'text') return;
    this.countsAtSend.set(edit.id, { before: this.index.count(edit.before), after: this.index.count(edit.after) });
  }

  /** True when the code now holds the new words more often than when the edit was sent, and the old words less often. */
  private confirmedInSource(edit: Edit): boolean {
    if (edit.kind !== 'text') return false;
    const then = this.countsAtSend.get(edit.id);
    if (!then) return false;
    const afterNow = this.index.count(edit.after);
    const beforeNow = this.index.count(edit.before);
    return afterNow > then.after && beforeNow < then.before;
  }

  private changed(): void {
    this.prune();
    this.clips.keep(this.heldClips());
    this.emit('change');
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.save();
    }, 200);
  }

  private prune(): void {
    const finished = [...this.edits.values()].filter((edit) => edit.status === 'landed' && !holdsVersion(edit));
    if (finished.length <= MAX_FINISHED_EDITS) return;
    finished.sort((a, b) => a.updatedAt - b.updatedAt);
    for (const edit of finished.slice(0, finished.length - MAX_FINISHED_EDITS)) this.dropEdit(edit.id);
  }

  save(): void {
    const data: Persisted = { edits: [...this.edits.values()], variations: [...this.variations.values()], made: Object.fromEntries(this.made) };
    const temporary = `${this.file}.tmp`;
    try {
      writeFileSync(temporary, JSON.stringify(data, null, 2));
      renameSync(temporary, this.file);
    } catch {
      // The project folder may be read-only; edits then live only as long as the hub.
    }
  }
}

/** Files named for a person: a few, then how many more. */
function listOf(files: string[]): string {
  return files.length <= 3 ? files.join(', ') : `${files.slice(0, 3).join(', ')} and ${files.length - 3} more`;
}

/** How the files of `listOf` are said to be as before: one file as it was, several as they were. */
const asWas = (files: string[]): string => (files.length === 1 ? 'it was' : 'they were');

/** The versions a page asks for with a note: how many, and nothing else. A note without them, or not pinned, has none. */
function askedVersions(edit: Edit): Versions | undefined {
  const count = Number(edit.versions?.count);
  if (!edit.versions || !isPinnedNote(edit) || !Number.isFinite(count)) return undefined;
  return { count: versionsToAsk(count), list: [] };
}

/** The first run of words in a piece of HTML, as the text node that holds it reads. */
function firstWords(html: string): string {
  const run = />([^<>]*[^<>\s][^<>]*)</.exec(html)?.[1] ?? '';
  return run
    .replace(/&(lt|gt|quot|#39|nbsp|amp);/g, (_, name: string) => ({ lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: '\u00a0', amp: '&' })[name] ?? '')
    .trim();
}
