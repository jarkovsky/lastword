import type { Edit, HubState } from '../shared/protocol.js';
import type { HubClient } from './api.js';

/** What is told of the edits to whoever shows them. */
interface Hooks {
  changed(): void;
  notify(message: string): void;
}

/** A change made here, shown over what the hub says until the hub has it. */
interface Unechoed {
  edit: Edit;
  /** When the hub took it. A moment later what the hub says is what stands; before that, never. */
  takenAt?: number;
  /** Saves it once more, for one the hub could not be given. */
  saveAgain?: () => void;
}

/** How long a change the hub took is shown over what it says, and an edit thrown away here stays away, until it tells of either. */
const ECHO_WAIT_MS = 5000;

/** The edits and the state of the agent as the hub tells them, with what was changed here over them until the hub has it. */
export class Edits {
  state: HubState = { edits: [], variations: [], agent: { connected: false, waiting: false }, activity: [] };
  /** False until the hub has answered, and again while it cannot be reached. */
  online = false;
  private readonly unechoed = new Map<string, Unechoed>();
  /** Edits thrown away here, with when: the hub may list them a moment longer. */
  private readonly droppedAt = new Map<string, number>();
  /** Saves and lookups on their way to the hub. A send waits for them. */
  private readonly tasks = new Set<Promise<unknown>>();

  constructor(
    private readonly api: HubClient,
    private readonly hooks: Hooks,
  ) {}

  get(id: string): Edit | undefined {
    return this.state.edits.find((edit) => edit.id === id);
  }

  /** Takes in how the hub says everything stands. */
  receive(remote: HubState): void {
    const now = Date.now();
    const edits = new Map(remote.edits.map((edit) => [edit.id, edit]));
    for (const [id, at] of this.droppedAt) {
      if (now - at > ECHO_WAIT_MS || !edits.delete(id)) this.droppedAt.delete(id);
    }
    for (const [id, { edit, takenAt }] of this.unechoed) {
      const echo = edits.get(id);
      if ((echo && echo.updatedAt >= edit.updatedAt) || (takenAt && now - takenAt > ECHO_WAIT_MS)) this.unechoed.delete(id);
      else edits.set(id, edit);
    }
    this.state = { ...remote, edits: [...edits.values()].sort((a, b) => a.createdAt - b.createdAt) };
    if (!this.online) this.saveUnsaved();
    this.online = true;
  }

  /** Shows an edit as it stands here, until the hub tells of it. */
  put(edit: Edit): Unechoed {
    const local: Unechoed = { edit };
    this.unechoed.set(edit.id, local);
    this.droppedAt.delete(edit.id);
    this.state = { ...this.state, edits: [...this.state.edits.filter((other) => other.id !== edit.id), edit] };
    return local;
  }

  /** Shows an edit no more. */
  drop(id: string): void {
    this.unechoed.delete(id);
    this.droppedAt.set(id, Date.now());
    this.state = { ...this.state, edits: this.state.edits.filter((edit) => edit.id !== id) };
  }

  /** Saves an edit with the hub, and does `then` once it is saved. One that could not be saved is kept, to save again. */
  save(edit: Edit, then?: () => Promise<unknown>): void {
    const local = this.unechoed.get(edit.id);
    const saving = async (): Promise<void> => {
      if (!(await this.ask(this.api.saveEdit(edit), 'Could not save the edit.'))) {
        if (local) local.saveAgain = () => this.save(edit, then);
        return;
      }
      if (local) local.takenAt = Date.now();
      if (then) await this.ask(then(), 'Could not keep the clip.');
    };
    this.track(saving());
  }

  private saveUnsaved(): void {
    for (const local of [...this.unechoed.values()]) {
      const { saveAgain } = local;
      local.saveAgain = undefined;
      saveAgain?.();
    }
  }

  /** Has a send, and leaving the page, wait for work that has to reach the hub before it. */
  track(task: Promise<unknown>): void {
    this.tasks.add(task);
    void task.finally(() => this.tasks.delete(task));
  }

  /** Waits until all of that has reached the hub, or was found not to. */
  async settled(): Promise<void> {
    while (this.tasks.size) await Promise.allSettled([...this.tasks]);
  }

  /** The edits that wait to be sent, or those of them that are named, once the hub has them all. */
  async waiting(only?: string[]): Promise<Edit[]> {
    this.saveUnsaved();
    await this.settled();
    return this.state.edits.filter((edit) => edit.status === 'pending' && (!only || only.includes(edit.id)));
  }

  /** Sends edits, or sends them again. Returns how many of them are left for an agent: the rest is in the code already. */
  async send(edits: Edit[]): Promise<number> {
    if (!edits.length) return 0;
    const sent = await this.change(
      edits.map((edit) => ({ ...edit, status: 'sent', result: undefined, updatedAt: Date.now() })),
      'Could not send.',
      () => this.api.send(edits.map((edit) => edit.id)),
    );
    return sent ? (sent.handed ?? edits.length) : 0;
  }

  /** Takes an edit back from the agent, to wait unsent. A note that was answered stands again as the agent left it, which only the hub knows. */
  async recall(id: string): Promise<void> {
    const edit = this.get(id);
    if (!edit) return;
    const taken: Edit[] = edit.thread?.length ? [] : [{ ...edit, status: 'pending', result: undefined, updatedAt: Date.now() }];
    await this.change(taken, 'Could not take it back.', () => this.api.recall(id));
  }

  /** Turns down what was made of a note, for the code to be put back as it was before. */
  reject(id: string): void {
    const edit = this.get(id);
    if (edit) this.track(this.change([answer(edit, { undo: true })], 'Could not ask for it to be put back.', () => this.api.reject(id)));
  }

  cancelVariations(id: string): void {
    this.state = { ...this.state, variations: this.state.variations.filter((request) => request.id !== id) };
    this.track(this.api.cancelVariations(id).catch(() => undefined));
  }

  /** Asks the hub for something, and tells the person when it could not be asked. */
  async ask<T>(asked: Promise<T>, failed: string): Promise<T | undefined> {
    try {
      return await asked;
    } catch {
      this.hooks.notify(`${failed} Is the dev server still running?`);
      return undefined;
    }
  }

  /** Shows edits as the person has just made them while the hub is asked for the same. When it cannot be, they are shown as they stood. */
  async change<T>(edits: Edit[], failed: string, ask: () => Promise<T>): Promise<T | undefined> {
    const before = edits.map(({ id }) => ({ edit: this.get(id), unechoed: this.unechoed.get(id) }));
    const made = edits.map((edit) => this.put(edit));
    const asked = ask();
    this.hooks.changed();
    const answer = await this.ask(asked, failed);
    if (answer !== undefined) {
      for (const one of made) one.takenAt = Date.now();
      return answer;
    }
    before.forEach(({ edit, unechoed }, index) => {
      // Changed again meanwhile: the later change stands.
      if (!edit || this.unechoed.get(edit.id) !== made[index]) return;
      this.unechoed.delete(edit.id);
      if (unechoed && !unechoed.takenAt) this.unechoed.set(edit.id, unechoed);
      this.state = { ...this.state, edits: this.state.edits.map((other) => (other.id === edit.id ? edit : other)) };
    });
    this.hooks.changed();
    return undefined;
  }
}

/** A note as the person has answered it, which it is shown as until the hub says how it stands. */
export function answer(edit: Edit, next: Partial<Edit>): Edit {
  const now = Date.now();
  const thread = [...(edit.thread ?? [])];
  if (edit.undo) thread.push({ by: 'person', text: '', at: edit.updatedAt, undo: true });
  else if (edit.note) thread.push({ by: 'person', text: edit.note, at: edit.updatedAt, ...(edit.clip ? { clip: edit.clip } : {}) });
  // As the hub keeps it: Last Word answered a note it put back itself, or whose agent was stopped.
  if (edit.result) thread.push({ by: edit.direct || edit.stopped ? 'lastword' : 'agent', text: edit.result, at: now });
  // A clip that comes with the answer is known once the hub has it.
  return { ...edit, ...next, thread, clip: undefined, result: undefined, confirmedBy: undefined, direct: undefined, stopped: undefined, status: 'sent', updatedAt: now };
}
