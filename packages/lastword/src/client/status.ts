import { type Edit, type HubState, aboutPage, inRound, lastAsked, offered } from '../shared/protocol.js';
import { firstWords } from '../shared/why.js';
import { type Child, h } from './build.js';
import { normalize } from './dom.js';

/** Whether an agent has an edit in hand: what it touches cannot be retyped until the agent is done. */
export const inHand = (edit: Edit): boolean => edit.status === 'working' || edit.status === 'applied';

/** Whether an edit did not work out. Retyping its text starts it over. */
export const gaveUp = (edit: Edit): boolean => edit.status === 'failed' || edit.status === 'mismatch';

/** Whether the page has a part in an edit while the editor is hidden: showing it, telling whether it landed, or taking its version out. */
export const needsPage = (edit: Edit): boolean => versionInCode(edit) || (!gaveUp(edit) && (edit.status !== 'landed' || edit.confirmedBy === 'source'));

/** A note whose versions are being made or compared on its card. */
export const comparing = (edit: Edit): boolean => inRound(edit) && edit.status !== 'pending';

/** Whether the code holds a version of a note that the person has not chosen: one tried, or one left in. */
export const versionInCode = (edit: Edit): boolean => !!edit.versions?.live && !edit.versions.chosen;

/** The version in the code that what was sent waits for: an agent gets no other work while the code holds one. */
export function waitsFor({ edits }: HubState): number | undefined {
  const holder = edits.find(versionInCode);
  return holder && edits.some((edit) => edit.status === 'sent' && edit !== holder) ? holder.versions!.live : undefined;
}

/** Whether the person chose a version of a note, and nothing was asked of it since. */
const versionChosen = (edit: Edit): boolean => !!edit.versions?.chosen && !!edit.direct;

/** A text on one line, cut to so many characters. */
export function shorten(text: string, length = 60): string {
  const flat = normalize(text);
  return flat.length > length ? `${flat.slice(0, length - 1)}…` : flat;
}

/**
 * Whether what an agent made of a note waits for the person's yes or no. Until they resolve it, reject it, answer it
 * or choose one of its versions, the note is unfinished: it keeps its marker and is not cleared with the rest.
 */
export const toDecide = (edit: Edit): boolean => edit.kind === 'note' && !aboutPage(edit) && edit.status === 'landed' && !edit.undo && !versionChosen(edit);

/** Whether a note is on the list of what is to decide: also one that has failed and left something of it, or a version, in the code. */
export const waits = (edit: Edit): boolean => toDecide(edit) || (edit.kind === 'note' && edit.status === 'failed' && (!!(edit.undo || edit.stopped) || versionInCode(edit)));

/** Whether there is nothing left to do about a change. */
export const isDone = (edit: Edit): boolean => edit.status === 'landed' && !toDecide(edit);

/** Whether the dev server starts Claude Code for what is sent: it is switched on, and not known to be missing. */
export const startsClaudeCode = (agent: HubState['agent']): boolean => !!(agent.own?.enabled && agent.own.available !== false);

/** Whether a note has been answered by an agent, so that the person can answer back. */
export const answered = (edit: Edit): boolean => edit.kind === 'note' && !aboutPage(edit) && (edit.status === 'landed' || edit.status === 'failed');

/** How a note's versions stand, for the head of its entry, on one line. Null when the note's own state says it. */
function versionsLine(edit: Edit): string | null {
  if (!inRound(edit)) return null;
  const { versions } = edit;
  const { live } = versions;
  const count = offered(edit).length;
  if (edit.status === 'failed') return live ? `Version ${live} is still in the code` : null;
  if ((edit.status === 'working' && versions.turn === 'back') || (edit.status === 'sent' && live)) return 'Putting the code back';
  if (edit.status !== 'working' && edit.status !== 'landed') return null;
  if (live && versions.list[live - 1]?.broken) return `Version ${live} does not run`;
  const [toCome, again] = edit.status === 'working' ? [versions.count - versions.list.length, versions.again?.length ?? 0] : [0, 0];
  const more = toCome > 0 ? `. ${toCome} to come` : again ? `. Redoing ${again}` : '';
  if (live) return more ? `Version ${live} is in the code${more}` : `Version ${live} is in the code now`;
  if (!count && toCome) return `Making ${versions.count} versions`;
  return `${count} ${count === 1 ? 'version' : 'versions'} to compare${more}`;
}

export function statusLine(edit: Edit, state: HubState): string {
  const { agent } = state;
  const versions = versionsLine(edit);
  if (versions) return versions;
  switch (edit.status) {
    case 'pending':
      return 'Not sent yet';
    case 'sent':
      // A retyped text may yet be written by the dev server itself: it is the agent's once the hub says why.
      if (edit.kind === 'text' && !edit.notWritten) return 'Sent';
      if (waitsFor(state)) return `Sent. It waits while version ${waitsFor(state)} is in the code`;
      if (agent.waiting) return 'Sent. Your agent is picking it up';
      if (agent.own?.running) return 'Sent. Waits for its turn';
      if (agent.own?.enabled && agent.own.available) return 'Sent. Claude Code is starting';
      return agent.connected ? 'Sent. Waiting for your agent' : 'Sent. No agent is there to take it';
    case 'working':
      return edit.undo ? 'The agent is putting it back' : 'The agent is working on it';
    case 'applied':
      return 'Changed in the code. Checking the page';
    case 'landed':
      if (edit.stopped) return 'Stopped. The code has its changes';
      if (edit.undo) return edit.direct ? 'Put back by Last Word' : 'Put back, says the agent';
      if (edit.confirmedBy === 'agent') return 'Done, says the agent';
      // Only a text can be looked for on the page.
      if (edit.kind === 'note' && edit.direct) return 'Done by Last Word';
      if (edit.direct) return edit.confirmedBy === 'page' ? 'Landed. Written straight into the code' : 'Written into the code. Checking the page';
      return edit.confirmedBy === 'page' ? 'Landed. The page shows it' : 'Landed. Found in the code';
    case 'failed':
      return edit.undo ? 'Could not be put back' : edit.stopped ? 'Could not be done. The code has some changes' : 'Could not be done';
    case 'mismatch':
      return 'The page shows something else';
  }
}

export function summary(edit: Edit): Child[] {
  if (edit.kind === 'note') {
    if (!edit.undo) return [shorten(edit.note ?? '')];
    // A note that was turned down asks for nothing in words: it is known by what was asked last.
    const asked = (edit.thread ?? []).filter((turn) => turn.by === 'person' && turn.text);
    return [asked.length ? `Rejected: ${shorten(asked[asked.length - 1].text, 40)}` : 'Rejected'];
  }
  if (normalize(edit.before) === normalize(edit.after)) return [`Changed inside “${shorten(edit.before, 40)}”`];
  return [h('s', null, shorten(edit.before, 28)), ` → ${shorten(edit.after, 34)}`];
}

/** Changes and notes, without the messages written to the agent, which live in the conversation. */
export const changesOf = (state: HubState): Edit[] => state.edits.filter((edit) => !aboutPage(edit));

/** How many changes stand where, and how many wait for the person. */
export interface Tally {
  edits: Edit[];
  pending: number;
  sent: number;
  /** The version in the code that these wait for. */
  waitsFor?: number;
  /** With the agent. */
  moving: number;
  /** The agent is done with these: the page has yet to show them. */
  checking: number;
  bad: number;
  /** Texts with other wordings to pick from. */
  toPick: number;
  /** Notes an agent answered. */
  decide: number;
}

export function tally(state: HubState): Tally {
  const edits = changesOf(state);
  const count = (...statuses: Edit['status'][]): number => edits.filter((edit) => statuses.includes(edit.status)).length;
  return {
    edits,
    pending: count('pending'),
    sent: count('sent'),
    waitsFor: waitsFor(state),
    moving: count('working'),
    checking: count('applied'),
    bad: count('failed', 'mismatch'),
    toPick: state.variations.filter((request) => request.status === 'done').length,
    decide: edits.filter(toDecide).length,
  };
}

/** What the dev server's own agent is at, and what waits for its turn, each by its words. */
export interface Turns {
  /** Left out when it has several changes in hand, or is between one and the next. */
  on?: string;
  next: string[];
}

export function turnsOf({ agent, edits }: HubState): Turns {
  if (!agent.own?.running) return { next: [] };
  const words = (edit: Edit): string => `“${firstWords(edit.kind === 'note' ? lastAsked(edit) : edit.after || edit.before)}”`;
  const on = edits.filter((edit) => edit.status === 'working');
  const next = edits.filter((edit) => edit.status === 'sent');
  // A note that is to be put back goes first.
  return { ...(on.length === 1 ? { on: words(on[0]) } : {}), next: [...next.filter((edit) => edit.undo), ...next.filter((edit) => !edit.undo)].map(words) };
}

/** What waits, in one sentence. */
export function waitLine(next: string[]): string {
  if (!next.length) return '';
  const said = next.length > 3 ? [...next.slice(0, 2), `${next.length - 2} more`] : next;
  const all = [said.slice(0, -1).join(', '), said.at(-1)].filter(Boolean).join(' and ');
  return `${all} ${next.length === 1 ? 'waits for its turn' : 'wait for their turn'}.`;
}

/** How the agent is, and fewer words for it, for where there is no room for the whole: a file by its name alone. */
export interface AgentStatus {
  state: 'off' | 'ready' | 'idle' | 'busy';
  label: string;
  short?: string;
  turns?: Turns;
}

export function agentStatus(state: HubState, online: boolean): AgentStatus {
  const { agent, activity, edits } = state;
  const { own } = agent;
  if (!online) return { state: 'off', label: 'Dev server unreachable', short: 'Offline' };
  if (own?.running) {
    const label = activity.findLast((line) => line.kind === 'step' || line.kind === 'start')?.text ?? 'Claude Code is working…';
    const short = label.replace(/\S*\/(\S+)/g, '$1');
    return { state: 'busy', label, ...(short !== label ? { short } : {}), turns: turnsOf(state) };
  }
  if (edits.some((edit) => edit.status === 'working')) return { state: 'busy', label: 'Your agent is working…' };
  if (agent.waiting) return { state: 'ready', label: 'Your agent is listening' };
  if (own?.enabled && own.available) return { state: 'ready', label: 'Claude Code ready' };
  if (own?.enabled && own.available === undefined) return { state: 'idle', label: 'Looking for Claude Code…' };
  if (agent.connected) return { state: 'idle', label: 'Agent connected' };
  return { state: 'off', label: 'No agent' };
}
