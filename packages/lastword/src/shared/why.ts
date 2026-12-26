import { type Edit, lastAsked } from './protocol.js';

/**
 * Why the dev server left something to the agent. The server gives a code; what a person reads for it is here and
 * nowhere else. A code is a key of these tables, so one without a line does not compile.
 */

/** Why a retyped text was not written into the code. */
const TEXT = {
  ambiguous: 'these words are written in more than one place',
  mixed: 'the code puts this text together from words and data',
  'not-found': 'these words were not found as they are in the code',
  'in-package': 'these words are also written in a package the app uses',
  'in-json': 'these words are also written in a JSON file, where the page may get them',
  unread: 'one of the files this text comes through could not be read',
  'in-test': 'these words are written only in a test or a story',
  'not-this-element': 'the one place that holds these words is not where this element gets its text',
  'code-changed': 'the code has changed since the page was loaded',
  emptied: 'the new text is empty',
  'maybe-code': 'the words found may be part of the code, not text the page shows',
  'reads-differently': 'the file writes these words differently than the page shows them',
  'needs-care': 'the new words need care in the kind of file they are in',
  'changes-more': 'putting the new words in would have changed more than the words',
  'moves-elements': 'words of that length would move what stands after them on the same line of the code',
  'unsafe-file': 'the file they are in could not be changed safely',
  'across-texts': 'the words changed across more than one part of the element',
  'holds-version': 'these words are part of a version of a note that is in the code just now',
  'writes-nothing': 'the dev server is set to write nothing itself',
  'not-shown': 'the page did not show the words written into the code',
  unknown: 'Last Word was not sure where these words are written',
} as const;

/** Why the code of a note was not put back, or a version of one not put in. */
const BACK = {
  'no-record': 'Last Word has no record of what was changed for this note',
  'own-agent': 'an agent of your own worked on this note, and Last Word keeps only what its own Claude Code writes',
  'other-changes': 'the agent made this change in one run together with other changes',
  'too-much': 'more was changed for this note than Last Word keeps',
  'let-go': 'Last Word keeps whole files for the latest notes only',
  'not-kept': '{file} is not a file Last Word keeps whole',
  secret: '{file} may hold secrets, so Last Word keeps no copy of it',
  'outside-project': 'the agent changed a file outside the project',
  'cut-off': 'the agent was stopped before it had said everything it changed, and a file it did not name has changed',
  killed: 'the dev server stopped while the agent was at work, so Last Word does not know all that was changed',
  'changed-meanwhile': '{file} was also changed by something besides the agent while it worked',
  'changed-between': "{file} was changed between the agent's turns",
  'changed-since': '{file} has changed since the agent wrote it',
  'in-the-way': 'something is already at {file}',
  'does-not-fit': 'what it replaces in {file} does not stand there exactly once',
  'does-not-parse': 'the code of {file} would have a mistake in it',
  'other-version': 'the version of another note is in the code, and it could not be taken out',
  'no-changes': 'it changes nothing in the code',
  'not-allowed': '{file} is not a file Last Word may write',
  'write-failed': '{file} could not be written',
  'not-read-back': '{file} did not read back as written',
  'writes-nothing': 'the dev server is set to write nothing itself',
  'agent-at-work': 'the agent is at work in the code; try it once it has finished',
  'cut-short': 'an earlier put-back was cut short, and a file has changed since: Last Word puts nothing back until .lastword/writing.json is deleted',
  unknown: 'Last Word was not sure it could put it back exactly',
} as const;

/** What is said another way of a version to try: it was built from the code as it was, and is checked against that. */
const TRY: Partial<Record<BackReason, string>> = {
  'changed-since': '{file} has changed since this version was made',
  'cut-short': 'an earlier change of the code was cut short, and a file has changed since: Last Word writes nothing until .lastword/writing.json is deleted',
  unknown: 'Last Word was not sure it could put it in exactly',
};

export type TextReason = keyof typeof TEXT;
export type BackReason = keyof typeof BACK;

export interface Refusal<Reason extends TextReason | BackReason = TextReason | BackReason> {
  code: Reason;
  /** The file it is about. */
  file?: string;
  /** Files that a write which failed half way could not put back as they were. */
  left?: string[];
}

/** A refusal as an earlier version of Last Word kept it, which was a sentence: it reads as one not known. */
export const savedRefusal = <Reason extends TextReason | BackReason>(saved: Refusal<Reason> | string | undefined): Refusal<Reason | 'unknown'> | undefined =>
  typeof saved === 'string' ? { code: 'unknown' } : saved;

/** Why a text went to the agent, as a plain clause without a full stop. */
export const plainWhy = (why: Refusal): string => TEXT[why.code as TextReason] ?? TEXT.unknown;

/** Why the code of a note went to the agent to put back, as a plain clause without a full stop. */
export const plainBack = (why: Refusal): string => aboutFile(why, BACK[why.code as BackReason] ?? BACK.unknown);

/** Why a version was not put in the code to try, as a plain clause without a full stop. */
export const plainTry = (why: Refusal): string => aboutFile(why, TRY[why.code as BackReason] ?? BACK[why.code as BackReason] ?? TRY.unknown!);

function aboutFile({ file = '', left }: Refusal, line: string): string {
  const also = left?.length ? `, and these files could not be put back as they were before it tried: ${left.join(', ')}` : '';
  return line.replace('{file}', () => file) + also;
}

/** Why the version the person pressed "Try it" on was not put in, for the card. One left in the code has its own line. */
export function tryWhy(edit: Edit): string | null {
  const versions = edit.versions;
  if (!versions?.refused || versions.live) return null;
  return `Last Word did not put it in the code: ${plainTry(versions.refused)}.`;
}

/** Why a change is the agent's to do, for its card, or nothing. A note says so only of code put back or a version put in. */
export function agentWhy(edit: Edit): string | null {
  if (!edit.notWritten) return null;
  if (edit.kind === 'note') return edit.undo ? backWhy(edit) : edit.versions?.chosen ? useWhy(edit) : null;
  const why = plainWhy(edit.notWritten);
  switch (edit.status) {
    case 'sent':
      return `This one goes to the agent: ${why}.`;
    case 'working':
    case 'applied':
      return `The agent is doing this one: ${why}.`;
    case 'landed':
    case 'failed':
    case 'mismatch':
      return `This one went to the agent: ${why}.`;
    default:
      return null;
  }
}

/** The line on the card of a note whose chosen version the agent builds again, when Last Word did not put it in. */
function useWhy(edit: Edit): string | null {
  const number = edit.versions?.chosen;
  // An agent of the person's own built the versions: there was never anything for Last Word to put in.
  const why = edit.notWritten?.code === 'own-agent' ? 'your own agent built it, and Last Word keeps only what its own Claude Code writes' : plainBack(edit.notWritten ?? { code: 'unknown' });
  switch (edit.status) {
    case 'sent':
    case 'working':
      return `The agent is building version ${number} again. Last Word did not put it in itself: ${why}.`;
    case 'landed':
    case 'failed':
      return `The agent was asked to build version ${number} again. Last Word did not put it in itself: ${why}.`;
    default:
      return null;
  }
}

/** The line on the card of a note that was turned down, when the agent puts its code back and not Last Word. */
function backWhy(edit: Edit): string | null {
  const why = plainBack(edit.notWritten ?? { code: 'unknown' });
  switch (edit.status) {
    case 'sent':
    case 'working':
      return `The agent is putting this back. Last Word did not do it itself: ${why}.`;
    case 'landed':
    case 'failed':
      return `The agent was asked to put this back. Last Word did not do it itself: ${why}.`;
    default:
      return null;
  }
}

/** The line in the activity when a text goes to the agent, with its first words to tell which one. */
export function handedLine(edit: Edit): string {
  if (edit.kind === 'note' && edit.versions?.chosen && !edit.undo) return `Building version ${edit.versions.chosen} again goes to the agent: ${plainBack(edit.notWritten ?? { code: 'unknown' })}.`;
  if (edit.kind === 'note') {
    return `Putting back “${firstWords(lastAsked(edit))}” goes to the agent: ${plainBack(edit.notWritten ?? { code: 'unknown' })}.`;
  }
  return `“${firstWords(edit.before)}” goes to the agent: ${plainWhy(edit.notWritten ?? { code: 'unknown' })}.`;
}

function firstWords(text: string): string {
  const words = text.replace(/\s+/g, ' ').trim();
  const cut = words.slice(0, 48);
  return words.length > 48 ? `${(cut.includes(' ') ? cut.slice(0, cut.lastIndexOf(' ')) : cut).replace(/[\s,.;:]+$/, '')}…` : words;
}
