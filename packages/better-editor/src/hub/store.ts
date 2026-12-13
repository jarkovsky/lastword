import { EventEmitter } from 'node:events';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ProjectIndex, normalizeText } from '../core/project.js';
import type {
  AgentPresence,
  AgentWork,
  Edit,
  EditResult,
  HubState,
  VariationRequest,
} from '../shared/protocol.js';

const AGENT_TIMEOUT_MS = 15_000;
const MAX_FINISHED_EDITS = 200;

interface Persisted {
  edits: Edit[];
}

/**
 * Holds the edits of one project and moves them through their statuses.
 * Emits `change` whenever anything a page or an agent can see has changed.
 */
export class Store extends EventEmitter {
  readonly index: ProjectIndex;
  private edits = new Map<string, Edit>();
  private variations = new Map<string, VariationRequest>();
  /** How many source literals matched an edit's old and new text when it was sent. */
  private countsAtSend = new Map<string, { before: number; after: number }>();
  private agents = new Map<string, number>();
  private waiting = new Set<string>();
  private saveTimer: NodeJS.Timeout | null = null;
  private readonly file: string;

  constructor(readonly root: string) {
    super();
    this.setMaxListeners(0);
    this.index = new ProjectIndex(root);
    const dir = join(root, '.better-editor');
    mkdirSync(dir, { recursive: true });
    this.file = join(dir, 'state.json');
    try {
      const saved = JSON.parse(readFileSync(this.file, 'utf8')) as Persisted;
      for (const edit of saved.edits ?? []) {
        // An agent that held an edit when the hub stopped is gone: offer the edit again.
        if (edit.status === 'working') edit.status = 'sent';
        this.edits.set(edit.id, edit);
      }
    } catch {
      // No saved state yet.
    }
  }

  state(): HubState {
    return {
      edits: [...this.edits.values()].sort((a, b) => a.createdAt - b.createdAt),
      variations: [...this.variations.values()],
      agent: this.presence(),
    };
  }

  presence(): AgentPresence {
    const now = Date.now();
    for (const [id, seen] of this.agents) {
      if (now - seen > AGENT_TIMEOUT_MS && !this.waiting.has(id)) this.agents.delete(id);
    }
    return { connected: this.agents.size > 0, waiting: this.waiting.size > 0 };
  }

  // ---- The page ----

  /**
   * Creates an edit, or replaces one that no agent has in hand: it goes back to
   * waiting to be sent. An edit an agent is working on, or has finished, is left as it is.
   */
  saveEdit(edit: Edit): Edit {
    const existing = this.edits.get(edit.id);
    if (existing && (existing.status === 'working' || existing.status === 'applied' || existing.status === 'landed')) {
      return existing;
    }
    const now = Date.now();
    const saved: Edit = {
      ...edit,
      status: 'pending',
      result: undefined,
      confirmedBy: undefined,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    this.countsAtSend.delete(saved.id);
    this.edits.set(saved.id, saved);
    this.changed();
    return saved;
  }

  removeEdit(id: string): void {
    if (this.edits.delete(id)) this.changed();
  }

  /** Clears edits that are finished, so the page stops showing them. */
  dismiss(ids: string[]): void {
    let removed = false;
    for (const id of ids) {
      const edit = this.edits.get(id);
      if (edit && edit.status !== 'sent' && edit.status !== 'working') removed = this.edits.delete(id) || removed;
    }
    if (removed) this.changed();
  }

  /** Hands pending edits to the agent. Returns how many were sent. */
  send(ids?: string[]): number {
    let count = 0;
    for (const edit of this.edits.values()) {
      if (edit.status !== 'pending' && edit.status !== 'failed' && edit.status !== 'mismatch') continue;
      if (ids && !ids.includes(edit.id)) continue;
      edit.status = 'sent';
      edit.result = undefined;
      edit.confirmedBy = undefined;
      edit.updatedAt = Date.now();
      this.countsAtSend.set(edit.id, {
        before: this.index.count(edit.before),
        after: this.index.count(edit.after),
      });
      count++;
    }
    if (count) this.changed();
    return count;
  }

  /** The page reports what it shows for an edit once the code has changed. */
  observe(id: string, shows: string): void {
    const edit = this.edits.get(id);
    if (!edit || (edit.status !== 'applied' && edit.status !== 'landed' && edit.status !== 'working')) return;
    const matches = normalizeText(shows) === normalizeText(edit.after);
    if (matches) {
      if (edit.status === 'landed' && edit.confirmedBy === 'page') return;
      edit.status = 'landed';
      edit.confirmedBy = 'page';
    } else if (edit.status === 'working') {
      return;
    } else {
      edit.status = 'mismatch';
      edit.result = `The agent reported this as done, but the page shows "${shows}".`;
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
      status: 'pending',
      result: undefined,
      confirmedBy: undefined,
      reverts: edit.id,
      createdAt: now,
      updatedAt: now,
    };
    this.edits.delete(id);
    this.edits.set(reverse.id, reverse);
    this.send([reverse.id]);
    return reverse;
  }

  saveVariation(request: VariationRequest): VariationRequest {
    const saved: VariationRequest = { ...request, status: 'waiting', options: [], createdAt: Date.now() };
    this.variations.set(saved.id, saved);
    this.changed();
    return saved;
  }

  removeVariation(id: string): void {
    if (this.variations.delete(id)) this.changed();
  }

  // ---- The agent ----

  agentSeen(id: string): void {
    const known = this.agents.has(id);
    this.agents.set(id, Date.now());
    if (!known) this.emit('change');
  }

  agentGone(id: string): void {
    this.waiting.delete(id);
    if (this.agents.delete(id)) this.emit('change');
  }

  setWaiting(id: string, waiting: boolean): void {
    const before = this.waiting.size;
    if (waiting) this.waiting.add(id);
    else this.waiting.delete(id);
    this.agents.set(id, Date.now());
    if ((before > 0) !== (this.waiting.size > 0)) this.emit('change');
  }

  hasWork(): boolean {
    for (const edit of this.edits.values()) if (edit.status === 'sent') return true;
    for (const request of this.variations.values()) if (request.status === 'waiting') return true;
    return false;
  }

  /** Gives the agent everything that is waiting and marks it as being worked on. */
  takeWork(): AgentWork {
    const work: AgentWork = { edits: [], variations: [] };
    for (const edit of this.edits.values()) {
      if (edit.status !== 'sent') continue;
      edit.status = 'working';
      edit.updatedAt = Date.now();
      work.edits.push(edit);
    }
    for (const request of this.variations.values()) {
      if (request.status !== 'waiting') continue;
      request.status = 'working';
      work.variations.push(request);
    }
    if (work.edits.length || work.variations.length) this.changed();
    return work;
  }

  /** Records what the agent did with each edit, then checks the source for the ones it applied. */
  report(results: EditResult[]): { id: string; status: Edit['status'] | 'unknown' }[] {
    this.index.refresh(true);
    const outcome = results.map((result) => {
      const edit = this.edits.get(result.id);
      if (!edit) return { id: result.id, status: 'unknown' as const };
      edit.result = result.note;
      edit.updatedAt = Date.now();
      if (edit.status === 'landed') {
        // The page already showed the new text while the agent was still working.
      } else if (result.status === 'failed') {
        edit.status = 'failed';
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
    request.options = options;
    request.status = failure ? 'failed' : 'done';
    request.result = failure;
    this.changed();
    return true;
  }

  // ---- Internals ----

  /**
   * True when the source now holds the new text in a place it did not before,
   * or no longer holds the old text where it used to.
   */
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
    for (const edit of finished.slice(0, finished.length - MAX_FINISHED_EDITS)) this.edits.delete(edit.id);
  }

  save(): void {
    const data: Persisted = { edits: [...this.edits.values()] };
    const temporary = `${this.file}.tmp`;
    try {
      writeFileSync(temporary, JSON.stringify(data, null, 2));
      renameSync(temporary, this.file);
    } catch {
      // The project folder may be read-only; edits then live only as long as the hub.
    }
  }
}
