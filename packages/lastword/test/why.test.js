import assert from 'node:assert/strict';
import test from 'node:test';
import { ACROSS_TEXTS, NOT_SHOWN, WRITES_NOTHING, agentWhy, handedLine, plainWhy } from '../dist/shared/why.js';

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
