import { EventEmitter } from 'node:events';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type AgentActivity, type Edit, type VariationRequest, type Versions, aboutPage } from '../shared/protocol.js';
import { type Refusal, handedLine, savedRefusal } from '../shared/why.js';
import { type FileChange, carryPlaces } from './carry.js';
import { replaceFile } from './files.js';

const MAX_LANDED = 200;
const MAX_ACTIVITY = 60;
const SAVE_MS = 200;
/** Kinds of edit that an earlier version made, and this one no longer has, are left out when the state is read. */
const KINDS = new Set<Edit['kind']>(['text', 'block', 'note']);

/** An agent has the edit, or is to get it: the page cannot change it now. */
export const withAgent = (edit: Edit): boolean => edit.status === 'sent' || edit.status === 'working';

/** The code is being changed for the edit, or has been: the page watches for what it shows. */
export const inCode = (edit: Edit): boolean => edit.status === 'working' || edit.status === 'applied' || edit.status === 'landed';

/** A note pinned to an element: a conversation the person can answer back, and whose changes they can turn down. */
export const pinned = (edit: Edit | undefined): edit is Edit & { kind: 'note' } => edit?.kind === 'note' && !aboutPage(edit);

/** Whether the code holds one of a note's versions. The note stays as it is meanwhile, and no other work goes out. */
export const holdsVersion = (edit: Edit | undefined): boolean => !!edit?.versions?.live && !edit.versions.chosen;

/** An edit that is in a round of versions. */
export type InRound = Edit & { versions: Versions };

/** Files named for a person: a few, then how many more. */
export const listOf = (files: string[]): string => (files.length <= 3 ? files.join(', ') : `${files.slice(0, 3).join(', ')} and ${files.length - 3} more`);

/** How the files of `listOf` are said to be as before. */
export const asWas = (files: string[]): string => (files.length === 1 ? 'it was' : 'they were');

/**
 * One project's edits, and what the person can follow of the work on them. What each status means: `EditStatus`.
 * Emits `change` when a page or an agent has something new to see, and `drop` with an edit that goes.
 */
export class Edits extends EventEmitter<{ change: []; drop: [Edit] }> {
  /** Requests for other wordings, saved with the edits. */
  readonly variations = new Map<string, VariationRequest>();
  /** What an agent had in hand when the last hub stopped. */
  readonly cutOff: Edit[] = [];
  activity: AgentActivity[] = [];
  private readonly edits = new Map<string, Edit>();
  private readonly file: string;
  private lines = 0;
  private saving: NodeJS.Timeout | null = null;

  constructor(readonly root: string) {
    super();
    this.setMaxListeners(0);
    const dir = join(root, '.lastword');
    prepare(dir);
    this.file = join(dir, 'state.json');
    this.load();
  }

  get(id: string): Edit | undefined {
    return this.edits.get(id);
  }

  all(): Edit[] {
    return [...this.edits.values()];
  }

  put(edit: Edit): void {
    this.edits.set(edit.id, edit);
  }

  /** Every edit that goes, goes through here, so that whoever keeps something for it lets go of that too. */
  drop(id: string): boolean {
    const edit = this.edits.get(id);
    if (!edit) return false;
    this.edits.delete(id);
    this.emit('drop', edit);
    return true;
  }

  /** Clears edits that are finished. A note whose version may be in the code stays. */
  dismiss(ids: string[]): void {
    const gone = ids.filter((id) => {
      const edit = this.edits.get(id);
      return edit && !withAgent(edit) && !holdsVersion(edit) && this.drop(id);
    });
    if (gone.length) this.changed();
  }

  /** Gives an edit to the agent. `why` is why Last Word did not do it itself: the person is told, on the edit and in the activity. */
  handOver(edit: Edit, why?: Refusal): void {
    if (why) {
      edit.notWritten = why;
      this.log('handed', handedLine(edit));
    }
    Object.assign(edit, {
      // An agent that tries again should know what went wrong the first time.
      previous: edit.status === 'pending' ? undefined : edit.result,
      status: 'sent',
      result: undefined,
      confirmedBy: undefined,
      direct: undefined,
      stopped: undefined,
      updatedAt: Date.now(),
    } satisfies Partial<Edit>);
    if (edit.kind === 'note' && aboutPage(edit)) this.log('person', edit.note ?? '');
  }

  /** The edits made on an element of the page, which have places in the code. */
  placed(): Edit[] {
    return this.all().filter((edit) => !aboutPage(edit));
  }

  /** Moves the places of edits along with a change of their files, so that each element is found again. */
  carry(changes: FileChange[]): void {
    if (carryPlaces(this.placed(), changes)) this.changed();
  }

  /** Adds a line to what the person can follow of the agent's work. */
  log(kind: AgentActivity['kind'], text: string): void {
    const line = text.replace(/\s+/g, ' ').trim().slice(0, 600);
    if (!line) return;
    const last = this.activity.at(-1);
    if (last?.kind === kind && last.text === line && (kind === 'step' || kind === 'say')) return;
    this.activity = [...this.activity, { id: ++this.lines, at: Date.now(), kind, text: line }].slice(-MAX_ACTIVITY);
    this.emit('change');
  }

  changed(): void {
    this.prune();
    this.emit('change');
    this.saving ??= setTimeout(() => {
      this.saving = null;
      this.save();
    }, SAVE_MS);
  }

  save(): void {
    try {
      replaceFile(this.file, JSON.stringify({ edits: this.all(), variations: [...this.variations.values()] }));
    } catch {
      // The project folder may be read-only; edits then live only as long as the hub.
    }
  }

  private prune(): void {
    const landed = this.all().filter((edit) => edit.status === 'landed' && !holdsVersion(edit));
    if (landed.length <= MAX_LANDED) return;
    landed.sort((a, b) => a.updatedAt - b.updatedAt);
    for (const edit of landed.slice(0, landed.length - MAX_LANDED)) this.drop(edit.id);
  }

  private load(): void {
    let saved: { edits?: Edit[]; variations?: VariationRequest[] };
    try {
      saved = JSON.parse(readFileSync(this.file, 'utf8')) as typeof saved;
    } catch {
      return;
    }
    for (const edit of saved.edits ?? []) {
      if (!KINDS.has(edit.kind)) continue;
      edit.notWritten = savedRefusal(edit.notWritten);
      if (edit.versions) edit.versions.refused = savedRefusal(edit.versions.refused);
      for (const version of edit.versions?.list ?? []) version.notKept = savedRefusal(version.notKept);
      // The agent that had it is gone with the last hub.
      if (edit.status === 'working') {
        edit.status = 'sent';
        this.cutOff.push(edit);
      }
      this.edits.set(edit.id, edit);
    }
    for (const request of saved.variations ?? []) {
      if (!request?.id || !request.text) continue;
      if (request.status === 'working') request.status = 'waiting';
      this.variations.set(request.id, request);
    }
  }
}

/** Makes the hub's folder. It holds a token and whole files of the project: nobody else reads it, and it never reaches git. */
function prepare(dir: string): void {
  mkdirSync(dir, { recursive: true });
  try {
    chmodSync(dir, 0o700);
  } catch {
    // Someone else's folder.
  }
  try {
    writeFileSync(join(dir, '.gitignore'), '*\n', { flag: 'wx' });
  } catch {
    // Already there, or the folder cannot be written.
  }
}
