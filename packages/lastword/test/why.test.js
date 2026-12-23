import assert from 'node:assert/strict';
import test from 'node:test';
import { ACROSS_TEXTS, NOT_SHOWN, WRITES_NOTHING, agentWhy, handedLine, plainBack, plainTry, plainWhy, tryWhy } from '../dist/shared/why.js';

const GENERAL = 'Last Word was not sure where these words are written';

/** Every reason the dev server gives for not writing a text itself, as it gives them now. */
const REASONS = [
  'only a retyped text is written directly',
  'the text was emptied',
  'the text is not written in one known place (ambiguous)',
  'the text is not written in one known place (mixed)',
  'the text is not written in one known place (data)',
  'the code has moved on since the page was rendered',
  'the only match is in a test or a story',
  'the element that shows the text does not take it from elsewhere',
  'a package the project uses holds the same words',
  'not a plain file',
  'the file is outside the project',
  'the file is not UTF-8',
  'the file could not be changed: Error: EACCES: permission denied',
  'there is no new text',
  'the file does not parse',
  'the text is no longer at that place',
  'the code no longer holds the old text there',
  'the place may be code, not copy',
  'the changed file would not parse',
  'the change would alter more than the text',
  'the new text did not end up where the old one was',
  'the code would not read as typed',
  'the file would not read as typed',
  'the page shows the text differently than the file writes it',
  'the new text would move elements of the page in the code',
  'the value needs care in front matter',
  'the text holds a mark that ends code',
  'the text would start a block of another kind',
  WRITES_NOTHING,
  ACROSS_TEXTS,
  NOT_SHOWN,
];

test('each reason the dev server gives is told in plain words of its own, never as it is given', () => {
  for (const why of REASONS) {
    const plain = plainWhy(why);
    assert.notEqual(plain, GENERAL, `${why} has a line of its own`);
    assert.notEqual(plain, why, `${why} is not shown as it is`);
    assert.doesNotMatch(plain, /\(|\)|:|parse|UTF|front matter|copy\b/, `${why} reads plainly: ${plain}`);
  }
  assert.equal(plainWhy('the text is not written in one known place (ambiguous)'), 'these words are written in more than one place');
  assert.equal(plainWhy('a package the project uses holds the same words'), 'these words are also written in a package the app uses');
});

test('a reason that is not known gets a general line', () => {
  assert.equal(plainWhy('some reason added later'), GENERAL);
  assert.equal(plainWhy(''), GENERAL);
});

test('the card of a text says whether the agent is about to do it, is doing it or did it, and a note or a waiting text says nothing', () => {
  const text = { kind: 'text', before: 'Same words', after: 'Other words', notWritten: 'the text is not written in one known place (ambiguous)' };
  const line = (status, more = {}) => agentWhy({ ...text, status, ...more });
  assert.equal(line('sent'), 'This one goes to the agent: these words are written in more than one place.');
  assert.equal(line('working'), 'The agent is doing this one: these words are written in more than one place.');
  assert.equal(line('applied'), 'The agent is doing this one: these words are written in more than one place.');
  assert.equal(line('landed'), 'This one went to the agent: these words are written in more than one place.');
  assert.equal(line('failed'), 'This one went to the agent: these words are written in more than one place.');
  assert.equal(line('pending'), null);
  assert.equal(line('sent', { notWritten: undefined }), null);
  assert.equal(line('sent', { kind: 'note' }), null);
});

test('the line in the activity names the text by its first words', () => {
  const long = 'Effortlessly create stunning invoices that elevate your brand and delight your customers.';
  assert.equal(
    handedLine({ kind: 'text', before: long, notWritten: 'a package the project uses holds the same words' }),
    '“Effortlessly create stunning invoices that…” goes to the agent: these words are also written in a package the app uses.',
  );
});

/** Every reason the dev server gives for not putting back itself what its agent wrote for a note, as it gives them now. */
const BACK = [
  ['there is no record of what was changed for the note', 'Last Word has no record of what was changed for this note'],
  ["the record is not complete: an agent of the person's own worked on the note", 'an agent of your own worked on this note, and Last Word keeps only what its own Claude Code writes'],
  ['the record is not complete: the run had other changes as well', 'the agent made this change in one run together with other changes'],
  ['the record is not complete: more was changed than is kept', 'more was changed for this note than Last Word keeps'],
  ['the record is not complete: a file is not kept whole: src/big.json', 'src/big.json is not a file Last Word keeps whole'],
  ['the record is not complete: a file is outside the project: /elsewhere/a.ts', 'the agent changed a file outside the project'],
  ['the record is not complete: the run was cut off, and a file it did not name has changed', 'the agent was stopped before it had said everything it changed, and a file it did not name has changed'],
  ['the record is not complete: something besides the agent changed a file while it worked: src/a.css', 'src/a.css was also changed by something besides the agent while it worked'],
  ['the record is not complete: a file that may hold secrets is not kept: .env.local', '.env.local may hold secrets, so Last Word keeps no copy of it'],
  ['a file that may hold secrets is not written: config/.env', 'config/.env may hold secrets, so Last Word keeps no copy of it'],
  ["a file changed between the agent's turns: src/a.tsx", "src/a.tsx was changed between the agent's turns"],
  ['a file changed since the agent wrote it: src/a.tsx', 'src/a.tsx has changed since the agent wrote it'],
  ['a file is in the way: src/new.tsx', 'something is already at src/new.tsx'],
  ['a file is not one Last Word may write: ../a.ts', '../a.ts is not a file Last Word may write'],
  ['a file could not be written: src/a.tsx: ENOSPC', 'src/a.tsx could not be written'],
  ['a file did not read back as written: src/a.tsx', 'src/a.tsx did not read back as written'],
  [
    'an earlier write was cut short and could not be undone',
    'an earlier put-back was cut short, and a file has changed since: Last Word puts nothing back until .lastword/writing.json is deleted',
  ],
  [
    'a file changed since the agent wrote it: src/b.tsx; and could not put back as it was: src/a.tsx (EACCES)',
    'src/b.tsx has changed since the agent wrote it, and these files could not be put back as they were before it tried: src/a.tsx',
  ],
];

test('each reason for not putting back a note itself is told in plain words, with the file it is about', () => {
  for (const [why, plain] of BACK) assert.equal(plainBack(why), plain, why);
  assert.equal(plainBack('some reason added later'), 'Last Word was not sure it could put it back exactly');
});

test('the card of a note that was turned down says why the agent puts it back and not Last Word', () => {
  const note = { kind: 'note', undo: true, before: 'Hi', after: '', note: 'Lighter', notWritten: 'a file changed since the agent wrote it: src/Card.tsx' };
  assert.equal(agentWhy({ ...note, status: 'sent' }), 'The agent is putting this back. Last Word did not do it itself: src/Card.tsx has changed since the agent wrote it.');
  assert.equal(agentWhy({ ...note, status: 'landed' }), 'The agent was asked to put this back. Last Word did not do it itself: src/Card.tsx has changed since the agent wrote it.');
  // Put back by Last Word, or not turned down: nothing to say.
  assert.equal(agentWhy({ ...note, status: 'landed', notWritten: undefined }), null);
  assert.equal(agentWhy({ ...note, undo: undefined, status: 'sent' }), null);
  assert.equal(
    handedLine({ ...note, thread: [{ by: 'person', text: 'Make the card lighter', at: 0 }, { by: 'agent', text: 'Done', at: 0 }] }),
    'Putting back “Make the card lighter” goes to the agent: src/Card.tsx has changed since the agent wrote it.',
  );
});

/** Every reason the dev server gives for not putting a version in the code to try, as it gives them now. */
const TRY = [
  ['an agent is at work in the code', 'the agent is at work in the code; try it once it has finished'],
  ['a file changed since the agent wrote it: src/App.tsx', 'src/App.tsx has changed since this version was built'],
  ['a file is in the way: src/new.tsx', 'something is already at src/new.tsx'],
  ['a file is not one Last Word may write: ../a.ts', '../a.ts is not a file Last Word may write'],
  ['a file could not be written: src/a.tsx: ENOSPC', 'src/a.tsx could not be written'],
  ['a file did not read back as written: src/a.tsx', 'src/a.tsx did not read back as written'],
  [
    'an earlier write was cut short and could not be undone',
    'an earlier change of the code was cut short, and a file has changed since: Last Word writes nothing until .lastword/writing.json is deleted',
  ],
  ['there is no record of what was changed for the note', 'Last Word has no record of what was changed for this note'],
  ['the record is not complete: more was changed than is kept', 'more was changed for this note than Last Word keeps'],
  [WRITES_NOTHING, 'the dev server is set to write nothing itself'],
  [
    'a file changed since the agent wrote it: src/b.tsx; and could not put back as it was: src/a.tsx (EACCES)',
    'src/b.tsx has changed since this version was built, and these files could not be put back as they were before it tried: src/a.tsx',
  ],
];

test('each reason for not putting a version in to try is told in plain words, with the file it is about', () => {
  for (const [why, plain] of TRY) assert.equal(plainTry(why), plain, why);
  assert.equal(plainTry('some reason added later'), 'Last Word was not sure it could put it in exactly');
});

test('the card of a note whose version was not put in to try says why, and says nothing once one is in the code', () => {
  const note = { kind: 'note', before: '', after: '', note: 'Other layouts', status: 'landed', versions: { count: 2, list: [], refused: 'a file changed since the agent wrote it: src/App.tsx' } };
  assert.equal(tryWhy(note), 'Last Word did not put it in the code: src/App.tsx has changed since this version was built.');
  assert.equal(tryWhy({ ...note, versions: { ...note.versions, refused: 'some reason added later' } }), 'Last Word did not put it in the code: Last Word was not sure it could put it in exactly.');
  // Tried, or not refused: nothing to say. A version left in the code says why in a line of its own.
  assert.equal(tryWhy({ ...note, versions: { ...note.versions, refused: undefined } }), null);
  assert.equal(tryWhy({ ...note, status: 'failed', versions: { ...note.versions, live: 1, dirty: true } }), null);
  assert.equal(tryWhy({ ...note, versions: { ...note.versions, live: 1, dirty: true } }), null);
});
