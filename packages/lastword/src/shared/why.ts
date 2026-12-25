/**
 * Why a retyped text went to the agent instead of being written into the code by the dev server, why the
 * code of a note that was turned down went to the agent to put back, why a chosen version went to it to
 * build again, and why a version was not put in to try, in words a person reads. The dev
 * server's own reasons are written for developers, and a person is never shown them as they are: each is
 * turned into a plain line here, and one this file does not know gets a general line. This is the only
 * place that does it, for the card of the change and for the activity alike.
 */

import { type Edit, lastAsked } from './protocol.js';

/** The dev server was told to write nothing itself: everything goes to the agent. */
export const WRITES_NOTHING = 'the dev server writes nothing itself';
/** The words were retyped across more than one text of an element, so no one place holds them. */
export const ACROSS_TEXTS = 'the change spans more than one text';
/** Written into the code once, the page did not show it: that place was not the one the page reads. */
export const NOT_SHOWN = 'the page did not show what was written';
/** The file holds a version of a note that is to be taken out exactly as it was put in. */
export const HOLDS_VERSION = 'the file holds a version of a note';

/** Said when a reason is not one of those below. */
const GENERAL = 'Last Word was not sure where these words are written';

/** The dev server's reasons, by how they begin, and what a person is told for each. */
const PLAIN: [RegExp, string][] = [
  [/^the text is not written in one known place \(ambiguous\)/, 'these words are written in more than one place'],
  [/^the text is not written in one known place \(mixed\)/, 'the code puts this text together from words and data'],
  [/^the text is not written in one known place/, 'these words were not found as they are in the code'],
  [/^a package the project uses holds the same words/, 'these words are also written in a package the app uses'],
  [/^the only match is in a test or a story/, 'these words are written only in a test or a story'],
  [/^the element that shows the text does not take it from elsewhere/, 'the one place that holds these words is not where this element gets its text'],
  [/^(the code has moved on|the text is no longer at that place|the code no longer holds the old text)/, 'the code has changed since the page was loaded'],
  [/^(the text was emptied|there is no new text)/, 'the new text is empty'],
  [/^the place may be code, not copy/, 'the words found may be part of the code, not text the page shows'],
  [/^the page shows the text differently than the file writes it/, 'the file writes these words differently than the page shows them'],
  [/^(the value needs care|the text holds a mark that ends code|the text would start a block)/, 'the new words need care in the kind of file they are in'],
  [/^(the changed file would not parse|the change would alter more than the text|the new text did not end up|the (code|file) would not read as typed)/, 'putting the new words in would have changed more than the words'],
  [/^the new text would move elements of the page in the code/, 'words of that length would move what stands after them on the same line of the code'],
  [/^(not a plain file|the file is outside the project|the file is not UTF-8|the file does not parse|the file could not be changed)/, 'the file they are in could not be changed safely'],
  [/^only a retyped text is written directly|^the change spans more than one text/, 'the words changed across more than one part of the element'],
  [/^the file holds a version of a note/, 'these words are in a file that holds a version of a note just now'],
  [/^the dev server writes nothing itself/, 'the dev server is set to write nothing itself'],
  [/^the page did not show what was written/, 'the page did not show the words written into the code'],
];

/** Why a text went to the agent, as a plain clause without a full stop. */
export function plainWhy(why: string): string {
  return PLAIN.find(([pattern]) => pattern.test(why))?.[1] ?? GENERAL;
}

/** Said when a reason for not putting a note's code back is not one of those below. */
const GENERAL_BACK = 'Last Word was not sure it could put it back exactly';

/**
 * Why the dev server did not put back itself what its agent wrote for a note (`hub/restore.ts`), and what a
 * person is told for each. A reason that names a file ends with it, after the last colon of its own words.
 */
const PLAIN_BACK: [RegExp, (file: string) => string][] = [
  [/^there is no record of what was changed/, () => 'Last Word has no record of what was changed for this note'],
  [/^the record is not complete: an agent of the person's own/, () => 'an agent of your own worked on this note, and Last Word keeps only what its own Claude Code writes'],
  [/^the record is not complete: the run had other changes/, () => 'the agent made this change in one run together with other changes'],
  [/^the record is not complete: more was changed than is kept/, () => 'more was changed for this note than Last Word keeps'],
  [/^the record is not complete: a file is not kept whole: ([^;]+)/, (file) => `${file} is not a file Last Word keeps whole`],
  [/^(?:the record is not complete: )?a file that may hold secrets is not (?:kept|written): ([^;]+)/, (file) => `${file} may hold secrets, so Last Word keeps no copy of it`],
  [/^the record is not complete: a file is outside the project/, () => 'the agent changed a file outside the project'],
  [/^the record is not complete: the run was cut off/, () => 'the agent was stopped before it had said everything it changed, and a file it did not name has changed'],
  [/^the record is not complete: the dev server stopped/, () => 'the dev server stopped while the agent was at work, so Last Word does not know all that was changed'],
  [/^the record is not complete: something besides the agent changed a file while it worked: ([^;]+)/, (file) => `${file} was also changed by something besides the agent while it worked`],
  [/^a file changed between the agent's turns: ([^;]+)/, (file) => `${file} was changed between the agent's turns`],
  [/^a file changed since the agent wrote it: ([^;]+)/, (file) => `${file} has changed since the agent wrote it`],
  [/^a file is in the way: ([^;]+)/, (file) => `something is already at ${file}`],
  [/^a file is not one Last Word may write: ([^;]+)/, (file) => `${file} is not a file Last Word may write`],
  [/^a file could not be written: (.+?): /, (file) => `${file} could not be written`],
  [/^a file did not read back as written: ([^;]+)/, (file) => `${file} did not read back as written`],
  [/^the dev server writes nothing itself/, () => 'the dev server is set to write nothing itself'],
  [/^an agent is at work in the code/, () => 'the agent is at work in the code; try it once it has finished'],
  [
    /^an earlier write was cut short/,
    () => 'an earlier put-back was cut short, and a file has changed since: Last Word puts nothing back until .lastword/writing.json is deleted',
  ],
];

/** Why the code of a note that was turned down went to the agent to put back, as a plain clause without a full stop. */
export function plainBack(why: string): string {
  return plainOf(why, PLAIN_BACK, GENERAL_BACK);
}

/** Said when a reason for not putting a version in the code to try is not one of those of a trial or of a put-back. */
const GENERAL_TRY = 'Last Word was not sure it could put it in exactly';

/**
 * Why the dev server did not put a version of a note in the code for the person to try, where it is not said as for
 * a put-back: the versions were built from the code as it was, and are checked against that.
 */
const PLAIN_TRY: [RegExp, (file: string) => string][] = [
  [/^a file changed since the agent wrote it: ([^;]+)/, (file) => `${file} has changed since this version was built`],
  [
    /^an earlier write was cut short/,
    () => 'an earlier change of the code was cut short, and a file has changed since: Last Word writes nothing until .lastword/writing.json is deleted',
  ],
];

/** Why a version was not put in the code to try, as a plain clause without a full stop. */
export function plainTry(why: string): string {
  return plainOf(why, [...PLAIN_TRY, ...PLAIN_BACK], GENERAL_TRY);
}

function plainOf(why: string, lines: [RegExp, (file: string) => string][], general: string): string {
  // A write that failed half way and could not go all the way back says which files are left as they were not.
  const left = /; and could not put back as it was: (.+)$/.exec(why)?.[1];
  const also = left ? `, and these files could not be put back as they were before it tried: ${left.replace(/ \([^)]*\)/g, '')}` : '';
  for (const [pattern, line] of lines) {
    const found = pattern.exec(why);
    if (found) return line(found[1] ?? '') + also;
  }
  return general + also;
}

/**
 * The line on the card of a note whose version Last Word did not put in the code when the person pressed "Try it",
 * or nothing. It lasts until the next press, or until another version is looked at. A version left in the code says
 * why in a line of its own.
 */
export function tryWhy(edit: Edit): string | null {
  const versions = edit.versions;
  if (edit.status !== 'landed' || !versions?.refused || versions.dirty) return null;
  return `Last Word did not put it in the code: ${plainTry(versions.refused)}.`;
}

/**
 * The line that says why a change is the agent's to do, for the card of the change, or nothing when it is
 * not: a text that waits has not gone yet, and a note says so only when the dev server did not put its code
 * back, or a chosen version in, itself.
 */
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
  const why = /an agent of the person's own/.test(edit.notWritten ?? '') ? 'your own agent built it, and Last Word keeps only what its own Claude Code writes' : plainBack(edit.notWritten ?? '');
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
  const why = plainBack(edit.notWritten ?? '');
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
  if (edit.kind === 'note' && edit.versions?.chosen && !edit.undo) return `Building version ${edit.versions.chosen} again goes to the agent: ${plainBack(edit.notWritten ?? '')}.`;
  if (edit.kind === 'note') {
    return `Putting back “${firstWords(lastAsked(edit))}” goes to the agent: ${plainBack(edit.notWritten ?? '')}.`;
  }
  return `“${firstWords(edit.before)}” goes to the agent: ${plainWhy(edit.notWritten ?? '')}.`;
}

function firstWords(text: string): string {
  const words = text.replace(/\s+/g, ' ').trim();
  const cut = words.slice(0, 48);
  return words.length > 48 ? `${(cut.includes(' ') ? cut.slice(0, cut.lastIndexOf(' ')) : cut).replace(/[\s,.;:]+$/, '')}…` : words;
}
