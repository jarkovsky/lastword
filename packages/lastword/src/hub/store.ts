import { EventEmitter } from 'node:events';
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { foldTypography } from '../core/markdown.js';
import { ProjectIndex, linkedPackages, normalizeText } from '../core/project.js';
import { NOT_THE_SOURCE, placeFor, writeDirect } from './direct.js';
import { OWN_ONLY, type Restored, SHARED, TOO_MUCH, type Wrote, incomplete, planBack, recover, writePlan } from './restore.js';
import {
  type AgentActivity,
  type AgentPresence,
  type AgentWork,
  type Edit,
  type EditResult,
  type HubState,
  type Look,
  type Made,
  type MadeLog,
  type OwnAgent,
  PAGE_TAG,
  type VariationRequest,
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

/** What an edit that waits on the page to be sent starts from: nothing of an earlier sending is left on it. */
const UNSENT = {
  status: 'pending',
  result: undefined,
  previous: undefined,
  confirmedBy: undefined,
  direct: undefined,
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
  /** How many turns the answer added to the note's history. */
  added: number;
}

export interface StoreOptions {
  /**
   * Lets the store write into source files by itself: a retyped text whose place is known beyond doubt,
   * and the code its own agent wrote for a note, put back when the person rejects it and the record of
   * it leaves no doubt (`restore.ts`). Left out, every change waits for an agent.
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
  /**
   * What the hub's own agent wrote for each note, turn by turn, every file whole before and after, so that
   * the hub can put it back itself. Kept on disk beside the state, one file for each note, and never told to a page.
   */
  private kept = new Map<string, Wrote[]>();
  /** How each note stood before the answer of the person's that an agent now has. */
  private answered = new Map<string, Answered>();
  /** The agent the hub runs by itself, when it has one. */
  private own: OwnAgent | undefined;
  private activity: AgentActivity[] = [];
  private activityId = 0;
  private saveTimer: NodeJS.Timeout | null = null;
  private readonly file: string;
  /** Where the pictures of what notes are pinned to are kept, one file for each: they are large. */
  private readonly looks: string;
  /** Where what the hub's own agent wrote for each note is kept, one file for each. */
  private readonly records: string;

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
    this.records = join(dir, 'wrote');
    try {
      const saved = JSON.parse(readFileSync(this.file, 'utf8')) as Persisted;
      for (const edit of saved.edits ?? []) {
        // Kinds of edit that an earlier version made and this one no longer has.
        if (!KINDS.has(edit.kind)) continue;
        // An agent that held an edit when the hub stopped is gone: offer the edit again.
        if (edit.status === 'working') edit.status = 'sent';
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
    } catch {
      // No saved state yet.
    }
    // A picture whose note is gone is of no use to anyone.
    try {
      for (const name of readdirSync(this.looks)) if (!this.edits.has(name.replace(/\.json$/, ''))) rmSync(join(this.looks, name), { force: true });
    } catch {
      // No pictures yet.
    }
    // A write into the code that a hub killed in its middle left half done is undone first.
    const undone = recover(root);
    if (undone.length) this.log('done', `A write into the code was cut short when the dev server stopped: ${listOf(undone)} went back as they were.`);
    // What the agent wrote for a note is kept as long as the note; a hub started again still has it.
    try {
      for (const name of readdirSync(this.records)) {
        const id = name.replace(/\.json$/, '');
        const turns = this.edits.has(id) ? readRecord(join(this.records, name)) : null;
        if (turns) this.kept.set(id, turns);
        else rmSync(join(this.records, name), { force: true });
      }
    } catch {
      // Nothing kept yet.
    }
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
    if (existing && inCode(existing)) return existing;
    const now = Date.now();
    const saved: Edit = { ...edit, ...UNSENT, createdAt: existing?.createdAt ?? now, updatedAt: now };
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
    if (this.dropEdit(id)) this.changed();
  }

  /** Drops an edit, and everything kept with it: its picture first of all. Every edit that goes, goes through here. */
  private dropEdit(id: string): boolean {
    const file = this.lookFile(id);
    if (file) rmSync(file, { force: true });
    this.forgetWrote(id);
    this.made.delete(id);
    this.answered.delete(id);
    this.countsAtSend.delete(id);
    this.taken.delete(id);
    return this.edits.delete(id);
  }

  private lookFile(id: string): string | null {
    return /^[\w-]{1,80}$/.test(id) ? join(this.looks, `${id}.json`) : null;
  }

  private recordFile(id: string): string | null {
    return /^[\w-]{1,80}$/.test(id) ? join(this.records, `${id}.json`) : null;
  }

  /** Keeps how a note's element looked when the note was sent. False when there is no such note, or it is no picture. */
  saveLook(id: string, look: Look): boolean {
    const file = this.lookFile(id);
    if (!file || this.edits.get(id)?.kind !== 'note') return false;
    if (typeof look?.html !== 'string' || typeof look.mark !== 'string' || !(look.width > 0) || !(look.height > 0)) return false;
    try {
      mkdirSync(this.looks, { recursive: true });
      const kept: Look = { html: look.html, width: look.width, height: look.height, mark: look.mark };
      if (Number.isInteger(look.index) && Number.isInteger(look.of)) Object.assign(kept, { index: look.index, of: look.of });
      writeFileSync(file, JSON.stringify(kept));
      return true;
    } catch {
      // The project folder may be read-only: then there is no picture to compare with.
      return false;
    }
  }

  look(id: string): Look | null {
    const file = this.lookFile(id);
    if (!file || !this.edits.has(id)) return null;
    try {
      return JSON.parse(readFileSync(file, 'utf8')) as Look;
    } catch {
      return null;
    }
  }

  /** Clears edits that are finished, so the page stops showing them. */
  dismiss(ids: string[]): void {
    let removed = false;
    for (const id of ids) {
      const edit = this.edits.get(id);
      if (edit && !withAgent(edit)) removed = this.dropEdit(id) || removed;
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
    this.backOff(edit);
    this.taken.delete(id);
    this.countsAtSend.delete(id);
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
    edit.note = stood.note;
    edit.result = stood.result;
    edit.status = stood.status;
    edit.confirmedBy = stood.confirmedBy;
    edit.undo = stood.undo;
    edit.direct = stood.direct;
    edit.notWritten = undefined;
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
    if (edit.undo) thread.push({ by: 'person', text: '', at: edit.updatedAt, undo: true });
    else if (edit.note) thread.push({ by: 'person', text: edit.note, at: edit.updatedAt });
    // What answered it last: the agent, or Last Word itself when it put the code back.
    if (edit.result) thread.push({ by: edit.direct ? 'lastword' : 'agent', text: edit.result, at: now });
    this.answered.set(edit.id, {
      note: edit.note,
      result: edit.result,
      status: edit.status,
      confirmedBy: edit.confirmedBy,
      undo: edit.undo,
      direct: edit.direct,
      added: thread.length - before,
    });
    edit.notWritten = undefined;
    edit.thread = thread.slice(-MAX_TURNS);
    // Sent as something new: what the agent said last is in the history, not a reason to try again,
    // so `handOver` keeps no `previous` of it.
    edit.status = 'pending';
  }

  /**
   * The person answers what the agent made of a note with another request: "even lighter".
   * It goes to the agent with everything said before. `shows` is what the element reads now.
   */
  follow(id: string, note: string, shows?: string): Edit | null {
    const edit = this.answeredNote(id);
    const text = String(note ?? '').trim().slice(0, MAX_NOTE);
    if (!edit || !text) return null;
    this.turnOver(edit);
    edit.note = text;
    edit.undo = undefined;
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
    if (!edit || edit.undo || (edit.status === 'failed' && !edit.thread?.length)) return null;
    this.turnOver(edit);
    edit.undo = true;
    const back = this.options.direct ? this.putBack(id) : null;
    if (back?.ok) {
      this.answered.delete(id);
      // The code is as it was before the note: there is nothing left to put back.
      this.made.delete(id);
      this.forgetWrote(id);
      edit.status = 'landed';
      edit.confirmedBy = 'source';
      edit.direct = true;
      edit.previous = undefined;
      edit.result = back.files.length
        ? `Last Word put the code back as it was before this note: ${listOf(back.files)}.`
        : 'Nothing in the code was changed for this note, so there was nothing to put back.';
      edit.updatedAt = Date.now();
      this.log('done', back.files.length ? `Put back ${listOf(back.files)} as it was before the note.` : 'Nothing in the code was changed for the note.');
    } else {
      this.handOver(edit, back?.why);
    }
    this.changed();
    return edit;
  }

  /** Writes back what the hub's own agent wrote for a note, when its record of that leaves no doubt. */
  private putBack(id: string): Restored {
    const plan = planBack(this.kept.get(id) ?? []);
    if ('why' in plan) return { ok: false, why: plan.why };
    const done = writePlan(this.root, plan);
    if (done.ok) this.index.refresh(true);
    return done;
  }

  /** Whether the store writes into source files by itself. */
  writes(): boolean {
    return !!this.options.direct;
  }

  /**
   * Keeps what one turn of the hub's own agent wrote while it had these notes, whole (`recordTurn` in
   * `restore.ts`). A run that had several edits says nothing about which of them a file was changed for,
   * and a turn that cannot be kept whole says why: from then on the note's record is not written from.
   */
  addWrote(ids: string[], turn: Wrote): void {
    const kept = ids.length > 1 && (turn.files.length || turn.incomplete) ? incomplete(SHARED) : turn;
    for (const id of ids) {
      const edit = this.edits.get(id);
      if (!edit || !isPinnedNote(edit)) continue;
      const turns = [...(this.kept.get(id) ?? []), kept];
      const size = JSON.stringify(turns).length;
      this.keepWrote(id, size > MAX_WROTE ? [...turns.slice(0, -1), incomplete(TOO_MUCH)] : turns);
    }
  }

  private keepWrote(id: string, turns: Wrote[]): void {
    this.kept.set(id, turns);
    const file = this.recordFile(id);
    if (!file) return;
    // Written at once, not with the state: a hub that is stopped a moment later still has it.
    try {
      mkdirSync(this.records, { recursive: true });
      writeFileSync(`${file}.tmp`, JSON.stringify({ turns }));
      renameSync(`${file}.tmp`, file);
    } catch {
      // The project folder may be read-only: the record lives as long as the hub.
    }
  }

  private forgetWrote(id: string): void {
    this.kept.delete(id);
    const file = this.recordFile(id);
    if (file) rmSync(file, { force: true });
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

  /** What the hub knows of what was replaced in the code for a note so far. */
  madeFor(id: string): MadeLog | undefined {
    return this.made.get(id);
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
    for (const edit of this.edits.values()) if (edit.status === 'sent' || this.leftBy(asking, edit)) return true;
    for (const request of this.variations.values()) if (request.status === 'waiting' || this.leftBy(asking, request)) return true;
    return false;
  }

  private leftBy(agent: string | undefined, item: { id: string; status: string }): boolean {
    return agent !== undefined && item.status === 'working' && this.taken.get(item.id) === agent;
  }

  /** How much is waiting for an agent to take. */
  waitingWork(): { edits: number; variations: number } {
    let edits = 0;
    let variations = 0;
    for (const edit of this.edits.values()) if (edit.status === 'sent') edits++;
    for (const request of this.variations.values()) if (request.status === 'waiting') variations++;
    return { edits, variations };
  }

  /**
   * Takes back what an agent had in hand, so it waits on the page again, unsent.
   * A message about the page is not a change that waits there: taken back, it is over.
   * Returns how many edits wait on the page again.
   */
  recallTaken(agent: string): number {
    let back = 0;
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
      this.backOff(edit);
      // An answer to a note that was taken back does not wait on the page: the note stands as it was answered.
      if (this.edits.get(item)?.status === 'pending') back++;
    }
    this.changed();
    return back;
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
      take(this.edits.values(), work.edits, 'sent', (edit) => {
        edit.status = 'working';
        edit.updatedAt = Date.now();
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
    if (fresh) this.changed();
    return work;
  }

  /**
   * Records what the agent did with each edit, then checks the source for the ones it applied.
   * `seen` says that the hub watched the agent work, as it does its own: what was replaced for a note is then
   * on record. Another agent's changes are not, and a record that misses some of them says so.
   */
  report(results: EditResult[], seen = false): { id: string; status: Edit['status'] | 'unknown' }[] {
    this.index.refresh(true);
    const outcome = results.map((result) => {
      const edit = this.edits.get(result.id);
      if (!edit) return { id: result.id, status: 'unknown' as const };
      this.taken.delete(edit.id);
      // Taken back by the person, or already finished: the report changes nothing.
      if (edit.status !== 'working' && edit.status !== 'sent' && edit.status !== 'landed') {
        return { id: edit.id, status: edit.status };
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
      // Answered: there is no going back to how it stood before.
      this.answered.delete(edit.id);
      if (edit.kind === 'note') {
        // The code is as it was before the note, so there is nothing left to put back.
        if (edit.undo && result.status !== 'failed') {
          this.made.delete(edit.id);
          this.forgetWrote(edit.id);
        } else if (!seen) {
          this.made.set(edit.id, { list: this.made.get(edit.id)?.list ?? [], partial: true });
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
    this.emit('change');
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.save();
    }, 200);
  }

  private prune(): void {
    const finished = [...this.edits.values()].filter((edit) => edit.status === 'landed');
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

/** What was kept of what the hub's own agent wrote for a note, or null when the file holds nothing that reads as such. */
function readRecord(file: string): Wrote[] | null {
  try {
    const turns = (JSON.parse(readFileSync(file, 'utf8')) as { turns?: unknown }).turns;
    if (!Array.isArray(turns)) return null;
    const files = (turn: Wrote): boolean =>
      Array.isArray(turn.files) &&
      turn.files.every((one) => typeof one?.file === 'string' && (one.before === null || typeof one.before === 'string') && (one.after === null || typeof one.after === 'string'));
    return (turns as Wrote[]).every((turn) => turn && files(turn) && (turn.dirs === undefined || (Array.isArray(turn.dirs) && turn.dirs.every((dir) => typeof dir === 'string'))))
      ? (turns as Wrote[])
      : null;
  } catch {
    return null;
  }
}

/** Files named for a person: a few, then how many more. */
function listOf(files: string[]): string {
  return files.length <= 3 ? files.join(', ') : `${files.slice(0, 3).join(', ')} and ${files.length - 3} more`;
}

/** The first run of words in a piece of HTML, as the text node that holds it reads. */
function firstWords(html: string): string {
  const run = />([^<>]*[^<>\s][^<>]*)</.exec(html)?.[1] ?? '';
  return run
    .replace(/&(lt|gt|quot|#39|nbsp|amp);/g, (_, name: string) => ({ lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: '\u00a0', amp: '&' })[name] ?? '')
    .trim();
}
