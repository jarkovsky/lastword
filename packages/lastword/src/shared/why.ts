/**
 * Why a retyped text went to the agent instead of being written into the code by the dev server,
 * in words a person reads. The dev server's own reasons are written for developers, and a person
 * is never shown them as they are: each is turned into a plain line here, and one this file does
 * not know gets a general line. This is the only place that does it, for the card of the change
 * and for the activity alike.
 */

import type { Edit } from './protocol.js';

/** The dev server was told to write nothing itself: everything goes to the agent. */
export const WRITES_NOTHING = 'the dev server writes nothing itself';
/** The words were retyped across more than one text of an element, so no one place holds them. */
export const ACROSS_TEXTS = 'the change spans more than one text';
/** Written into the code once, the page did not show it: that place was not the one the page reads. */
export const NOT_SHOWN = 'the page did not show what was written';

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
  [/^the dev server writes nothing itself/, 'the dev server is set to write nothing itself'],
  [/^the page did not show what was written/, 'the page did not show the words written into the code'],
];

/** Why a text went to the agent, as a plain clause without a full stop. */
export function plainWhy(why: string): string {
  return PLAIN.find(([pattern]) => pattern.test(why))?.[1] ?? GENERAL;
}

/**
 * The line that says why a retyped text is the agent's to do, for the card of the change, or
 * nothing when it is not: a note is always the agent's, and a text that waits has not gone yet.
 */
export function agentWhy(edit: Edit): string | null {
  if (!edit.notWritten || edit.kind === 'note') return null;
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

/** The line in the activity when a text goes to the agent, with its first words to tell which one. */
export function handedLine(edit: Edit): string {
  const words = edit.before.replace(/\s+/g, ' ').trim();
  const cut = words.slice(0, 48);
  const shown = words.length > 48 ? `${(cut.includes(' ') ? cut.slice(0, cut.lastIndexOf(' ')) : cut).replace(/[\s,.;:]+$/, '')}…` : words;
  return `“${shown}” goes to the agent: ${plainWhy(edit.notWritten ?? '')}.`;
}
