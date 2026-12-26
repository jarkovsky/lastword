import { type Edit, type Look, inRound } from '../shared/protocol.js';
import { Clips, type Recorded, fewerClips, forgetClips } from './clips.js';
import { type Edits, asWas, listOf, pinned } from './edits.js';
import type { Ledger } from './ledger.js';
import { Looks } from './looks.js';
import { type Restored, planBack, toDo } from './restore.js';
import type { Trial } from './trial.js';

/** How many turns of a note's conversation are kept, and how long a request may be. */
const MAX_TURNS = 40;
const MAX_NOTE = 4000;

/** What an answer changes on a note, to go back to when the person takes the answer back. */
const STANDS = ['note', 'result', 'status', 'confirmedBy', 'undo', 'direct', 'stopped', 'versions', 'clip'] as const satisfies (keyof Edit)[];
type Stood = Pick<Edit, (typeof STANDS)[number]> & {
  /** How many turns the answer added to the note's history. */
  added: number;
};

/** Notes as conversations: what was asked and answered stays with the note, and the person answers back or turns it down. */
export class Notes {
  readonly looks: Looks;
  readonly clips: Clips;
  /** How each note stood before the answer that an agent now has. */
  private readonly stood = new Map<string, Stood>();

  constructor(
    private readonly edits: Edits,
    private readonly ledger: Ledger,
    private readonly trial: Trial,
  ) {
    this.looks = new Looks(edits.root);
    this.clips = new Clips(edits.root);
    this.looks.sweep((id) => !!edits.get(id));
    const keepClips = (): void => this.clips.keep(edits.all(), this.stood.values());
    keepClips();
    edits.on('change', keepClips);
    edits.on('drop', ({ id }) => {
      this.looks.forget(id);
      this.stood.delete(id);
    });
  }

  /** Keeps how a note's element looked when the note was sent. */
  saveLook(id: string, look: Look): boolean {
    return this.edits.get(id)?.kind === 'note' && this.looks.write(id, look);
  }

  /** How a note's element looked before the note. */
  look(id: string): Look | null {
    return this.edits.get(id) ? this.looks.read(id) : null;
  }

  /** Gives a note that is not sent yet what the person recorded for it, or takes it off with null. */
  setClip(id: string, recorded: Recorded | null): Edit | null {
    const edit = this.edits.get(id);
    if (edit?.kind !== 'note' || edit.status !== 'pending') return null;
    const clip = recorded && this.clips.save(id, recorded);
    if (recorded && !clip) return null;
    edit.clip = clip ?? undefined;
    edit.updatedAt = Date.now();
    this.edits.changed();
    return edit;
  }

  /** The person answers what was made of a note with another request. `shows` is what the element reads now. */
  follow(id: string, note: string, shows?: string, recorded?: Recorded): Edit | null {
    const edit = this.answered(id);
    const asked = note.trim().slice(0, MAX_NOTE);
    // Versions are answered by choosing one, or the original.
    if (!edit || !asked || inRound(edit)) return null;
    const clip = recorded && this.clips.save(id, recorded);
    if (clip === null) return null;
    this.turnOver(edit);
    edit.note = asked;
    edit.undo = undefined;
    edit.clip = clip;
    fewerClips(edit);
    if (shows?.trim()) edit.before = shows.slice(0, 400);
    this.edits.handOver(edit);
    this.edits.changed();
    return edit;
  }

  /** The person turns down what was made of a note: the hub puts the code back when it is certain, and an agent otherwise. */
  reject(id: string): Edit | null {
    const edit = this.answered(id);
    if (!edit || edit.undo || inRound(edit) || (edit.status === 'failed' && !edit.thread?.length)) return null;
    // The code first: when the hub is killed meanwhile, the note stands as it did and can be rejected once more.
    const back = this.ledger.direct ? this.back(edit) : null;
    this.turnOver(edit);
    edit.undo = true;
    if (back?.ok) {
      const { files } = back;
      this.ledger.tellAgents(edit, files, 'put the code back as it was before a note, which the person rejected');
      const changed = this.ledger.of(edit.id).some((turn) => turn.files.length);
      const none = changed ? 'The code is already as it was before this note.' : 'Nothing in the code was changed for this note, so there was nothing to put back.';
      this.done(edit, files.length ? `Last Word put the code back as it was before this note: ${listOf(files)}.` : none);
      this.edits.log('done', files.length ? `Put back ${listOf(files)} as ${asWas(files)} before the note.` : none);
      // The state says so before the record goes, which a second rejection would need.
      this.edits.save();
      this.atBefore(edit);
    } else this.edits.handOver(edit, back?.why);
    this.edits.changed();
    return edit;
  }

  /** Puts the code back as it was before a note. A version that was put in the same files since steps aside for it. */
  private back(edit: Edit): Restored {
    const plan = planBack(this.ledger.of(edit.id));
    if ('why' in plan) return plan;
    const files = plan.changes.map((change) => change.file);
    return this.trial.aside(files, () => this.ledger.write(toDo(this.edits.root, plan), edit));
  }

  /** The code is as it was before the note: nothing is left to put back, and what was recorded for it shows what is gone. */
  atBefore(edit: Edit): void {
    this.ledger.forget(edit.id);
    forgetClips(edit);
  }

  /** Last Word did what was asked of a note itself. */
  done(edit: Edit, result: string): void {
    this.settled(edit.id);
    Object.assign(edit, { status: 'landed', confirmedBy: 'source', direct: true, stopped: undefined, previous: undefined, result, updatedAt: Date.now() } satisfies Partial<Edit>);
  }

  /** The person stopped the agent after it had changed the code for a note: the note stands answered, so that the change stays in sight. */
  stopped(edit: Edit, files: string[]): void {
    this.settled(edit.id);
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

  /** Moves what was asked and answered last into the note's history, and remembers how the note stood. */
  turnOver(edit: Edit): void {
    const now = Date.now();
    const thread = [...(edit.thread ?? [])];
    const before = thread.length;
    if (edit.undo) thread.push({ by: 'person', text: '', at: edit.updatedAt, undo: true });
    else if (edit.note) thread.push({ by: 'person', text: edit.note, at: edit.updatedAt, ...(edit.clip ? { clip: edit.clip } : {}) });
    if (edit.result) thread.push({ by: edit.direct || edit.stopped ? 'lastword' : 'agent', text: edit.result, at: now });
    const stood = Object.fromEntries(STANDS.map((key) => [key, edit[key]])) as Omit<Stood, 'added'>;
    this.stood.set(edit.id, { ...stood, versions: structuredClone(edit.versions), added: thread.length - before });
    // It is sent as something new: what the agent said last is history, not a reason to try again.
    Object.assign(edit, { notWritten: undefined, clip: undefined, thread: thread.slice(-MAX_TURNS), status: 'pending' } satisfies Partial<Edit>);
  }

  /** Puts an edit an agent had, or was to get, back to where the person left it: waiting, or a note as it was answered. */
  backOff(edit: Edit): void {
    const stood = this.stood.get(edit.id);
    this.stood.delete(edit.id);
    edit.updatedAt = Date.now();
    edit.notWritten = undefined;
    if (!stood) {
      edit.status = 'pending';
      return;
    }
    const { added, ...as } = stood;
    Object.assign(edit, as);
    const thread = edit.thread?.slice(0, Math.max(0, edit.thread.length - added));
    edit.thread = thread?.length ? thread : undefined;
  }

  /** There is no going back to how the note stood before its last answer. */
  settled(id: string): void {
    this.stood.delete(id);
  }

  /** A note that was answered, one way or the other: the person may answer back. */
  private answered(id: string): Edit | null {
    const edit = this.edits.get(id);
    return pinned(edit) && (edit.status === 'landed' || edit.status === 'failed') ? edit : null;
  }
}
