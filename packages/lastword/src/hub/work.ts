import type { ProjectIndex } from '../core/project.js';
import { type AgentWork, type Edit, type EditResult, type MadeLog, type Reported, type VariationRequest, aboutPage, inRound, newRound } from '../shared/protocol.js';
import type { TextReason } from '../shared/why.js';
import { OWN_AGENT } from './agents.js';
import type { DevServers } from './devservers.js';
import { type Edits, holdsVersion, inCode, pinned, withAgent } from './edits.js';
import type { Ledger } from './ledger.js';
import type { Notes } from './notes.js';
import { type Rounds, askedVersions } from './rounds.js';
import type { Texts } from './texts.js';
import type { Trial } from './trial.js';

const MAX_VARIATIONS = 40;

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

/** Brings edits, and requests for other wordings, from the page to an agent and back. */
export class Work {
  /** Which agent has each edit or request in hand. */
  private readonly taken = new Map<string, string>();

  constructor(
    private readonly edits: Edits,
    private readonly index: ProjectIndex,
    private readonly ledger: Ledger,
    private readonly trial: Trial,
    private readonly texts: Texts,
    private readonly notes: Notes,
    private readonly rounds: Rounds,
    private readonly devServers: DevServers,
  ) {
    edits.on('drop', ({ id }) => this.taken.delete(id));
  }

  // ---- The page ----

  /** Creates an edit, or replaces one that no agent has in hand. One that is in the code is left as it is. */
  save(edit: Edit): Edit {
    const existing = this.edits.get(edit.id);
    if (existing && (inCode(existing) || holdsVersion(existing))) return existing;
    const now = Date.now();
    const saved: Edit = { ...edit, ...UNSENT, versions: askedVersions(edit), createdAt: existing?.createdAt ?? now, updatedAt: now };
    // Only the hub says which clips there are: an agent is pointed at their files.
    saved.clip = existing?.clip;
    saved.thread = edit.thread?.map(({ clip: _, ...turn }) => turn);
    if (saved.kind === 'text') {
      // The page may have asked before the code last changed. A version that goes in or out moves this place along.
      const found = this.index.resolve({ text: saved.before, parent: saved.target.parent, callers: saved.target.callers });
      saved.resolution = found.kind === 'data' ? undefined : found;
    } else if (!saved.target.parent && !saved.resolution) {
      // An element with no place of its own, as a Markdown file renders them: it is found by its first words.
      const words = firstWords(saved.beforeHtml ?? '') || saved.before;
      const found = words ? this.index.resolve({ text: words, callers: saved.target.callers }) : undefined;
      if (found?.kind === 'literal') saved.resolution = found;
    }
    this.texts.settled(saved.id);
    this.edits.put(saved);
    this.edits.changed();
    return saved;
  }

  remove(id: string): void {
    if (!holdsVersion(this.edits.get(id)) && this.edits.drop(id)) this.edits.changed();
  }

  /**
   * Sends edits on their way, all that can be sent or those in `ids`, and says how many went. `stampsFrom` is when the
   * page's stamps last named the code, for an edit that puts another back.
   */
  send(ids?: string[], stampsFrom?: number): number {
    // Nothing is to wait for a version that the person's own tools have put back.
    this.trial.notice();
    const sent = this.edits.all().filter((edit) => ['pending', 'failed', 'mismatch'].includes(edit.status) && (!ids || ids.includes(edit.id)));
    // Only a text sent for the first time is written directly: one that did not hold needs someone who can look around.
    const first = this.ledger.direct ? sent.filter((edit) => edit.kind === 'text' && edit.status === 'pending') : [];
    const refused = this.texts.write(first, stampsFrom);
    const handed = sent.filter((edit) => edit.status !== 'landed');
    for (const edit of handed) this.handOver(edit, refused.get(edit));
    for (const edit of handed) this.texts.expect(edit);
    if (sent.length) this.edits.changed();
    return sent.length;
  }

  private handOver(edit: Edit, refused?: TextReason): void {
    if (refused) return this.edits.handOver(edit, { code: refused });
    if (edit.status === 'pending' && edit.kind !== 'note') {
      if (this.ledger.direct) return this.edits.handOver(edit, { code: 'across-texts' });
      // The person chose that, so the activity does not say it each time.
      edit.notWritten = { code: 'writes-nothing' };
    } else if (edit.direct && edit.status === 'mismatch') {
      this.texts.takeBack(edit);
      return this.edits.handOver(edit, { code: 'not-shown' });
    } else if (inRound(edit) && edit.status === 'failed' && !holdsVersion(edit)) {
      // Versions that came to nothing are made anew.
      edit.versions = newRound(edit.versions);
      this.ledger.endVersions(edit.id);
    } else if (edit.stopped) this.notes.remember(edit);
    this.edits.handOver(edit);
  }

  /** Creates and sends an edit that puts a finished edit's old text back. */
  revert(id: string, newId: string): Edit | null {
    const edit = this.edits.get(id);
    if (!edit || !['landed', 'applied', 'mismatch'].includes(edit.status)) return null;
    const now = Date.now();
    const reverse: Edit = {
      ...edit,
      ...UNSENT,
      id: newId,
      before: edit.after,
      after: edit.before,
      beforeHtml: edit.afterHtml,
      afterHtml: edit.beforeHtml,
      resolution: undefined,
      reverts: edit.id,
      createdAt: now,
      updatedAt: now,
    };
    this.edits.drop(id);
    this.edits.put(reverse);
    // Its stamps named the code when the edit was made. A text Last Word wrote itself left every element where it was;
    // what an agent did may have moved anything.
    this.send([newId], edit.direct ? edit.updatedAt : edit.createdAt);
    return reverse;
  }

  /** Takes an edit back from the agent: it waits on the page again, and a note stands as it was answered before. */
  recall(id: string): Edit | null {
    const edit = this.edits.get(id);
    if (!edit || !withAgent(edit)) return edit ?? null;
    if (inRound(edit)) this.rounds.stop(edit, this.taken.has(id));
    else {
      this.taken.delete(id);
      this.texts.settled(id);
      this.notes.backOff(edit);
    }
    this.edits.changed();
    return edit;
  }

  saveVariation(request: VariationRequest): VariationRequest {
    const { variations } = this.edits;
    const saved: VariationRequest = { ...request, status: 'waiting', options: [], createdAt: Date.now() };
    variations.set(saved.id, saved);
    // They are kept until the person picks one or turns them down. The oldest give way to new ones.
    const oldest = [...variations.values()].sort((a, b) => a.createdAt - b.createdAt).slice(0, Math.max(0, variations.size - MAX_VARIATIONS));
    for (const old of oldest) if (old.status !== 'working') variations.delete(old.id);
    this.edits.changed();
    return saved;
  }

  removeVariation(id: string): void {
    this.taken.delete(id);
    if (this.edits.variations.delete(id)) this.edits.changed();
  }

  // ---- The agent ----

  /** How much waits for an agent to take. */
  waiting(): { edits: number; variations: number } {
    return { edits: this.offered().length, variations: this.askedFor().length };
  }

  /** Whether there is work for an agent: `asking` is one that asks, which includes what it took before and never reported. */
  has(asking?: string): boolean {
    return this.offered(asking).length > 0 || this.askedFor(asking).length > 0;
  }

  /** Hands an agent all that waits for it, and what it took before and never reported: it would not ask if it were still on it. */
  take(agent: string): AgentWork {
    const again = [...this.offered(agent), ...this.askedFor(agent)].filter((item) => this.leftBy(agent, item)).map((item) => item.id);
    // Versions it was to say once more, and did not: the others are there to compare.
    for (const id of this.heldBy(agent)) this.leftOff(id);
    const edits = this.begin(this.offered(agent), agent);
    const variations = this.takeVariations(agent, Infinity, true);
    const made = Object.fromEntries(edits.map((edit) => [edit.id, this.ledger.madeFor(edit.id)] as const).filter((one): one is [string, MadeLog] => !!one[1]));
    const lastWord = edits.length ? this.ledger.since(agent) : [];
    return {
      edits,
      variations,
      root: this.edits.root,
      ...(again.length ? { again } : {}),
      ...(Object.keys(made).length ? { made } : {}),
      ...(lastWord.length ? { lastWord } : {}),
    };
  }

  /**
   * What the hub's own agent does in its next run: one note alone, so that all the run changes is known to be for that
   * note, or every other edit that waits, as none of those is turned down. A note that is to be put back goes first.
   */
  takeRun(): Edit[] {
    // What kept Last Word from putting a note back itself may be over by now, as when a version was in the code.
    const undone = this.ledger.direct ? this.offered().filter((edit) => edit.undo && this.notes.putBack(edit)) : [];
    if (undone.length) this.edits.changed();
    const ready = this.offered();
    const first = ready.find((edit) => edit.undo) ?? ready[0];
    return this.begin(first?.kind === 'note' ? [first] : ready.filter((edit) => edit.kind !== 'note'), OWN_AGENT);
  }

  /** Marks edits as worked on by an agent, but for those it has in hand already. */
  private begin(edits: Edit[], agent: string): Edit[] {
    const fresh = edits.filter((edit) => edit.status === 'sent');
    for (const edit of fresh) {
      edit.status = 'working';
      edit.updatedAt = Date.now();
      this.taken.set(edit.id, agent);
      if (inRound(edit)) this.rounds.begin(edit, agent === OWN_AGENT);
      else if (agent !== OWN_AGENT) this.ledger.unseen(edit.id);
    }
    if (fresh.length) this.edits.changed();
    return edits;
  }

  /** The same for requests for other wordings, `most` of them. */
  takeVariations(agent: string, most: number, left = false): VariationRequest[] {
    const requests = this.askedFor(left ? agent : undefined).slice(0, most);
    const fresh = requests.filter((request) => request.status === 'waiting');
    for (const request of fresh) {
      request.status = 'working';
      this.taken.set(request.id, agent);
    }
    if (fresh.length) this.edits.changed();
    return requests;
  }

  /**
   * The edits that can go out now. A turn of a note's versions goes alone, and nothing else goes while a version is
   * in the code: what another change did there could not be told apart from it.
   */
  private offered(agent?: string): Edit[] {
    const all = this.edits.all();
    const open = (edit: Edit): boolean => edit.status === 'sent' || this.leftBy(agent, edit);
    const holding = all.find((edit) => holdsVersion(edit));
    // The one whose version the hub could not take out is put back by an agent, before anything else.
    if (holding) return withAgent(holding) && open(holding) ? [holding] : [];
    const ready = all.filter(open);
    if (ready[0] && inRound(ready[0])) return [ready[0]];
    return ready.filter((edit) => !inRound(edit));
  }

  private askedFor(agent?: string): VariationRequest[] {
    return [...this.edits.variations.values()].filter((request) => request.status === 'waiting' || this.leftBy(agent, request));
  }

  private leftBy(agent: string | undefined, item: { id: string; status: string }): boolean {
    return agent !== undefined && item.status === 'working' && this.taken.get(item.id) === agent;
  }

  /** Which agent is in the middle of a turn of a note's versions. */
  roundHolder(id: string): string | undefined {
    const edit = this.edits.get(id);
    return edit && inRound(edit) ? this.taken.get(id) : undefined;
  }

  /** Whether an agent still has an edit in hand: the person may have taken it back since. */
  holds(agent: string, id: string): boolean {
    const edit = this.edits.get(id);
    return !!edit && this.leftBy(agent, edit);
  }

  /** Offers again what an agent took and will not finish. */
  giveBack(agent: string): void {
    for (const id of this.heldBy(agent)) {
      if (this.leftOff(id)) continue;
      this.taken.delete(id);
      const edit = this.edits.get(id);
      if (edit?.status === 'working') Object.assign(edit, { status: 'sent', updatedAt: Date.now() } satisfies Partial<Edit>);
      const request = this.edits.variations.get(id);
      if (request?.status === 'working') request.status = 'waiting';
    }
    this.edits.changed();
  }

  private leftOff(id: string): boolean {
    const edit = this.edits.get(id);
    return !!edit && inRound(edit) && this.rounds.leftOff(edit) && this.taken.delete(id);
  }

  /**
   * The person stopped an agent. What it had waits on the page again, unsent, but for a note that the files in `wrote`
   * were changed for. Says how many edits wait again, and how many notes stand with what is in the code.
   */
  stopped(agent: string, wrote: string[] = []): { back: number; kept: number } {
    let back = 0;
    let kept = 0;
    for (const id of this.heldBy(agent)) {
      this.taken.delete(id);
      const edit = this.edits.get(id);
      if (edit?.status !== 'working') continue;
      if (wrote.length && pinned(edit) && !inRound(edit)) {
        this.notes.stopped(edit, wrote);
        kept++;
      } else if (this.unsend(edit)) back++;
    }
    this.edits.changed();
    return { back, kept };
  }

  /** The person stopped the hub's own agent: what it had not begun waits on the page again as well. Says how many edits do. */
  stopWaiting(): number {
    const back = this.edits.all().filter((edit) => edit.status === 'sent' && this.unsend(edit)).length;
    this.edits.changed();
    return back;
  }

  /** Takes an edit from an agent, or from those that wait for one. Says whether it waits to be sent again. */
  private unsend(edit: Edit): boolean {
    this.texts.settled(edit.id);
    if (messageOnPage(edit)) this.edits.drop(edit.id);
    else if (inRound(edit)) this.rounds.stop(edit);
    else this.notes.backOff(edit);
    // A note that was answered before stands as it was then, and does not wait.
    return this.edits.get(edit.id)?.status === 'pending';
  }

  private heldBy(agent: string): string[] {
    return [...this.taken].filter(([, holder]) => holder === agent).map(([id]) => id);
  }

  /** An agent wrote into the code while it had these edits. `number` is that of the write. */
  wrote(agent: string, number: number): void {
    for (const id of this.heldBy(agent)) {
      const edit = this.edits.get(id);
      if (edit) edit.code = number;
    }
  }

  /** Looks in the code for the texts an agent has in hand, while it is still at work: it wrote these files just now. */
  confirm(agent: string, files: string[]): void {
    const texts = this.heldBy(agent).map((id) => this.edits.get(id)).filter((edit) => edit?.kind === 'text' && edit.status === 'working') as Edit[];
    if (!texts.length) return;
    this.index.reread(files);
    const landed = texts.filter((edit) => this.texts.landed(edit));
    for (const edit of landed) Object.assign(edit, { status: 'landed', confirmedBy: 'source', updatedAt: Date.now() } satisfies Partial<Edit>);
    if (landed.length) this.edits.changed();
  }

  /**
   * Records what an agent did with each edit, and looks in the code for the texts among them. `wrote` are the files it
   * changed, when the hub watched it work, as it does its own agent: what it replaced is then on record.
   */
  report(results: EditResult[], wrote?: string[]): Reported[] {
    // What an agent session of the person's own wrote, no one has told the dev server of.
    const write = wrote ? undefined : this.devServers.look();
    if (results.some((result) => this.edits.get(result.id)?.kind === 'text')) this.index.refresh(true);
    const reported = results.map((result): Reported => {
      const edit = this.edits.get(result.id);
      if (!edit) return { id: result.id, status: 'unknown' };
      if (write) edit.code = write;
      const versions = this.reportOne(edit, result, wrote);
      return { id: edit.id, status: edit.status, ...versions };
    });
    this.edits.changed();
    return reported;
  }

  private reportOne(edit: Edit, result: EditResult, wrote?: string[]): Partial<Reported> | undefined {
    const holder = this.taken.get(edit.id);
    this.taken.delete(edit.id);
    const failed = result.status === 'failed';
    // One the person took back meanwhile, or that is finished, stays as it is.
    if (!['working', 'sent', 'landed'].includes(edit.status)) return undefined;
    if (inRound(edit)) {
      if (!holder || edit.status !== 'working' || !edit.versions.turn) return undefined;
      const told = this.rounds.report(edit, result, !!wrote);
      // It may say some of them once more.
      if (told.missed) this.taken.set(edit.id, holder);
      return told;
    }
    if (edit.kind === 'note' && edit.status === 'landed') return undefined;
    if (messageOnPage(edit)) {
      // It lives on in the activity, not in the list of changes.
      if (failed) this.edits.log('failed', result.note || 'The agent could not do that.');
      else if (result.note) this.edits.log('say', result.note);
      this.edits.drop(edit.id);
      edit.status = failed ? 'failed' : 'landed';
      return undefined;
    }
    Object.assign(edit, { result: result.note, updatedAt: Date.now() } satisfies Partial<Edit>);
    this.notes.settled(edit.id);
    if (edit.kind === 'note') {
      if (edit.undo && !failed) this.notes.atBefore(edit);
      else if (!wrote) {
        this.ledger.markPartial(edit.id);
        this.ledger.unseen(edit.id);
      } else if (failed && !edit.undo) {
        // One that is sent again may have been left half done by the run before.
        const left = wrote.length || edit.thread?.length ? wrote : [...new Set(this.ledger.changedFor(edit.id))];
        if (left.length) this.notes.leftHalf(edit, left);
      }
    }
    // The page may have shown a new text already, while the agent was at work.
    if (edit.status !== 'landed') {
      if (failed) edit.status = 'failed';
      // Nothing can check a request made in words: the agent's word is all there is.
      else if (edit.kind === 'note') Object.assign(edit, { status: 'landed', confirmedBy: 'agent' } satisfies Partial<Edit>);
      else if (this.texts.landed(edit)) Object.assign(edit, { status: 'landed', confirmedBy: 'source' } satisfies Partial<Edit>);
      else edit.status = 'applied';
    }
    this.texts.settled(edit.id);
    return undefined;
  }

  /** The wordings an agent came up with, or why there are none. False when nobody asks for them any more. */
  answer(id: string, options: string[], failure?: string): boolean {
    const request = this.edits.variations.get(id);
    if (!request) return false;
    this.taken.delete(id);
    Object.assign(request, { options, status: failure ? 'failed' : 'done', result: failure } satisfies Partial<VariationRequest>);
    this.edits.changed();
    return true;
  }
}

/** A message about the page is not an edit that waits: it goes once it is answered. */
const messageOnPage = (edit: Edit): boolean => edit.kind === 'note' && aboutPage(edit);

/** The first run of words in a piece of HTML, as the text node that holds it reads. */
export function firstWords(html: string): string {
  // From the first character that is not space: a pattern that lets the space before it be read in two ways takes
  // hours over a long text with no tag after it.
  const run = />\s*([^<>\s][^<>]*)</.exec(html)?.[1] ?? '';
  return run
    .replace(/&(lt|gt|quot|#39|nbsp|amp);/g, (_, name: string) => ({ lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: '\u00a0', amp: '&' })[name] ?? '')
    .trim();
}
