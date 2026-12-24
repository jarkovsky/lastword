import { type Edit, type HubState, aboutPage, inRound } from '../shared/protocol.js';
import { type Child, h } from './build.js';
import { normalize } from './dom.js';
import { versionsLine } from './versions.js';

/**
 * How an edit stands, as the editor tells it: the line under it on its card, in the list of changes and on its marker,
 * and what the list says it is. Also the questions the interface asks of an edit wherever it draws one: is it the
 * person's to decide, has an agent answered it, are its versions being compared, is one of them in the code. They
 * read the edit alone, and they are kept apart from what draws them so that every part reads an edit the same way.
 */

/** A note whose versions are being made or compared on its card. */
export const comparing = (edit: Edit): boolean => inRound(edit) && edit.status !== 'pending';

/** Whether the code holds a version of a note that the person has not chosen: one tried, or one left in. */
export const versionInCode = (edit: Edit): boolean => !!edit.versions?.live && !edit.versions.chosen;

export function clip(text: string, length = 60): string {
  const flat = normalize(text);
  return flat.length > length ? `${flat.slice(0, length - 1)}…` : flat;
}

/**
 * Whether what an agent made of a note waits for the person's yes or no. Until they resolve it,
 * reject it or answer it, the note is unfinished: it keeps its marker and is not cleared with the rest.
 */
export const toDecide = (edit: Edit): boolean => edit.kind === 'note' && !aboutPage(edit) && edit.status === 'landed' && !edit.undo;

/** Whether the dev server starts Claude Code for what is sent: it is switched on, and not known to be missing. */
export const startsClaudeCode = (agent: HubState['agent']): boolean => !!(agent.own?.enabled && agent.own.available !== false);

/** Whether a note has been answered by an agent, so that the person can answer back. */
export const answered = (edit: Edit): boolean => edit.kind === 'note' && !aboutPage(edit) && (edit.status === 'landed' || edit.status === 'failed');

export function statusLine(edit: Edit, agent: HubState['agent']): string {
  const versions = versionsLine(edit);
  if (versions) return versions;
  switch (edit.status) {
    case 'pending':
      return 'Not sent yet';
    case 'sent':
      // A retyped text may yet be written by the dev server itself: it is the agent's once the hub says why.
      if (edit.kind === 'text' && !edit.notWritten) return 'Sent';
      if (agent.waiting) return 'Sent. Your agent is picking it up';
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
      if (edit.direct) return edit.confirmedBy === 'page' ? 'Landed. Written straight into the code' : 'Written into the code. Checking the page';
      return edit.confirmedBy === 'page' ? 'Landed. The page shows it' : 'Landed. Found in the code';
    case 'failed':
      return edit.undo ? 'Could not be put back' : 'Could not be done';
    case 'mismatch':
      return 'The page shows something else';
  }
}

export function summary(edit: Edit): Child[] {
  if (edit.kind === 'note') {
    if (!edit.undo) return [clip(edit.note ?? '')];
    // A note that was turned down asks for nothing in words: it is known by what was asked last.
    const asked = (edit.thread ?? []).filter((turn) => turn.by === 'person' && turn.text);
    return [asked.length ? `Rejected: ${clip(asked[asked.length - 1].text, 40)}` : 'Rejected'];
  }
  if (normalize(edit.before) === normalize(edit.after)) return [`Changed inside “${clip(edit.before, 40)}”`];
  return [h('s', null, clip(edit.before, 28)), ` → ${clip(edit.after, 34)}`];
}
