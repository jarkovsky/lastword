import { EventEmitter } from 'node:events';
import type { AgentPresence, OwnAgent } from '../shared/protocol.js';

/** The name the hub's own agent takes work under. */
export const OWN_AGENT = 'own';
/** How long an agent may be silent, with no connection open, before it counts as gone. */
const QUIET_MS = 15_000;

/** One agent of the person's own, through its bridge. */
interface Agent {
  seen: number;
  /** How many connections it holds open. */
  links: number;
  /** It waits for work right now. */
  waiting: boolean;
  /** Its bridge wakes it when edits are sent. */
  wakes: boolean;
}

/** Which agents are there. Emits `change`, and `leave` with the name of one that went. */
export class Agents extends EventEmitter<{ change: []; leave: [id: string] }> {
  private readonly agents = new Map<string, Agent>();
  /** The agent the hub runs by itself, when it has one. */
  private own: OwnAgent | undefined;

  presence(): AgentPresence {
    const all = [...this.agents.values()];
    return { connected: all.length > 0, waiting: all.some((one) => one.waiting), ...(this.own ? { own: this.own } : {}) };
  }

  /** Whether an agent of the person's own will take what is sent: one is waiting for it, or is woken by it. */
  external(): boolean {
    return [...this.agents.values()].some((one) => one.waiting || one.wakes);
  }

  /** Says how the hub's own agent is doing. */
  setOwn(own: Partial<OwnAgent>): void {
    const next = { enabled: true, running: false, model: '', effort: '', ...this.own, ...own };
    if (JSON.stringify(next) === JSON.stringify(this.own)) return;
    this.own = next;
    this.emit('change');
  }

  seen(id: string): Agent {
    const known = this.agents.get(id);
    if (known) return Object.assign(known, { seen: Date.now() });
    const agent: Agent = { seen: Date.now(), links: 0, waiting: false, wakes: false };
    this.agents.set(id, agent);
    this.emit('change');
    return agent;
  }

  linked(id: string, wakes: boolean): void {
    const agent = this.seen(id);
    agent.links++;
    agent.wakes ||= wakes;
  }

  /** A connection closed: after a goodbye that changes nothing, and before one the bridge may be reconnecting. */
  unlinked(id: string): void {
    if (!this.agents.has(id)) return;
    const agent = this.seen(id);
    agent.links = Math.max(0, agent.links - 1);
  }

  setWaiting(id: string, waiting: boolean): void {
    const agent = this.seen(id);
    if (agent.waiting === waiting) return;
    agent.waiting = waiting;
    this.emit('change');
  }

  gone(id: string): void {
    if (!this.agents.delete(id)) return;
    this.emit('leave', id);
    this.emit('change');
  }

  /** Forgets agents that left without saying so. */
  sweep(): void {
    const now = Date.now();
    for (const [id, agent] of this.agents) if (!agent.links && now - agent.seen > QUIET_MS) this.gone(id);
  }
}
