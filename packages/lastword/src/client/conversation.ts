import { type AgentActivity, type HubState, PACKAGE } from '../shared/protocol.js';
import { type Child, glyph, h, solid } from './build.js';
import { Drawn } from './drawn.js';
import type { Editor } from './editor.js';
import { startsClaudeCode, turnsOf, waitLine } from './status.js';

const WATCH = '“Watch for Last Word edits.”';

/** What the agent does and says, as it happens, and what is missing when there is no agent. */
export class Conversation {
  private readonly feed = h('div', { class: 'feed' });
  /** What the agent is at and what waits, as it is now: the feed above only says what was. */
  private readonly turns = h('div', { class: 'turns' });
  private readonly help = h('div', { class: 'help' });
  readonly el = h('div', { class: 'pane' }, this.feed, this.turns, this.help);
  private readonly drawn = new Drawn();
  private opens = true;

  constructor(private readonly editor: Editor) {}

  /** A feed that was out of sight has lost its place: it opens at its end. */
  reopen(): void {
    this.opens = true;
    this.drawn.forget('feed');
  }

  update(): void {
    const { agent, activity, writes } = this.editor.session.state;
    const running = !!agent.own?.running;
    const { on, next } = turnsOf(this.editor.session.state);
    const turns = [on && `The agent is at ${on}.`, waitLine(next)].filter(Boolean).join(' ');
    const turned = this.drawn.changed('turns', turns);
    const fed = this.drawn.changed('feed', activity.at(-1)?.id, activity.length, running, writes);
    if (turned || fed) {
      const atEnd = this.opens || this.feed.scrollHeight - this.feed.scrollTop - this.feed.clientHeight < 48;
      this.opens = false;
      this.turns.style.display = turns ? '' : 'none';
      this.turns.textContent = turns;
      if (fed) {
        const lines = activity.map((line, index) => feedLine(line, running && index === activity.length - 1));
        this.feed.replaceChildren(...(lines.length ? lines : [h('div', { class: 'empty' }, whatShowsHere(this.editor.session.state))]));
      }
      if (atEnd) this.feed.scrollTop = this.feed.scrollHeight;
    }
    if (this.drawn.changed('help', agent.own, agent.connected, agent.waiting)) {
      const help = solid(helpFor(agent));
      this.help.style.display = help.length ? '' : 'none';
      this.help.replaceChildren(...help);
    }
  }
}

function whatShowsHere({ agent, writes }: HubState): string {
  if (!startsClaudeCode(agent)) return 'What the agent does with your changes shows up here.';
  const what = writes === false ? 'What you send' : 'A plain change of words is written into the code by the dev server itself. Anything else';
  return `${what} is carried out by Claude Code, which the dev server starts for you. What it does shows up here as it happens, and the page updates by itself. You can also write to it below.`;
}

/** What the person can do for an agent to take what they send. */
function helpFor({ own, connected, waiting }: HubState['agent']): Child[] {
  const setup = h('code', null, `npx ${PACKAGE} setup --mcp`);
  if (own?.enabled && own.available === false && !connected) {
    return [`${own.reason ?? 'Claude Code was not found.'} Install Claude Code, or connect an agent of your own: run `, setup, ` and tell it ${WATCH}`];
  }
  // That there is none, the agent's button says above this.
  if (!own?.enabled && !connected) return ['To connect one, run ', setup, ` once, restart your agent, and tell it ${WATCH}`];
  if (waiting) return ['Your own agent is listening, so what you send goes to it.'];
  if (own?.enabled) return [];
  return ['Your agent is connected but not listening right now. It may be waiting for you to approve a step in its terminal. Otherwise tell it “Apply my Last Word edits.”'];
}

/** One line of the feed. `now` is the step that is going on. */
function feedLine(line: AgentActivity, now: boolean): HTMLElement {
  if (line.kind === 'person' || line.kind === 'say') return h('div', { class: `line ${line.kind}` }, line.text);
  const mark = now ? h('span', { class: 'spinner', style: 'margin-top:1px' }) : glyph(markOf(line));
  return h('div', { class: `line ${line.kind} ${now ? 'now' : ''}` }, mark, h('span', null, line.text));
}

function markOf({ kind, text }: AgentActivity): string {
  if (kind === 'done') return 'check';
  if (kind === 'failed') return 'alert';
  if (kind === 'stopped') return 'stop';
  if (kind === 'start' || kind === 'handed') return 'send';
  if (/^(Changing|Writing)/.test(text)) return 'pencil';
  return /^(Searching|Looking)/.test(text) ? 'search' : 'file';
}
