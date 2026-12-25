import assert from 'node:assert/strict';
import test from 'node:test';
import { agentWhy, handedLine, plainBack, plainTry, plainWhy, savedRefusal, tryWhy } from '../dist/shared/why.js';

const GENERAL = 'Last Word was not sure where these words are written';

test('a reason for not writing a text is told in plain words, and one that is not known in general ones', () => {
  assert.equal(plainWhy({ code: 'ambiguous' }), 'these words are written in more than one place');
  assert.equal(plainWhy({ code: 'in-package' }), 'these words are also written in a package the app uses');
  assert.equal(plainWhy({ code: 'some-code-added-later' }), GENERAL);
});

test('a reason kept as a sentence by an earlier version of Last Word gets the general line, wherever it is shown', () => {
  const saved = savedRefusal('the text is not written in one known place (ambiguous)');
  assert.equal(plainWhy(saved), GENERAL);
  assert.equal(plainBack(saved), 'Last Word was not sure it could put it back exactly');
  assert.equal(plainTry(saved), 'Last Word was not sure it could put it in exactly');
  // One kept as a code stays what it is, and none stays none.
  assert.deepEqual(savedRefusal({ code: 'changed-since', file: 'src/a.tsx' }), { code: 'changed-since', file: 'src/a.tsx' });
  assert.equal(savedRefusal(undefined), undefined);
});

test('the card of a text says whether the agent is about to do it, is doing it or did it, and a note or a waiting text says nothing', () => {
  const text = { kind: 'text', before: 'Same words', after: 'Other words', notWritten: { code: 'ambiguous' } };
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
    handedLine({ kind: 'text', before: long, notWritten: { code: 'in-package' } }),
    '“Effortlessly create stunning invoices that…” goes to the agent: these words are also written in a package the app uses.',
  );
});

test('a reason for not putting back a note names the file it is about, and the files that could not go back', () => {
  assert.equal(plainBack({ code: 'changed-since', file: 'src/a.tsx' }), 'src/a.tsx has changed since the agent wrote it');
  assert.equal(plainBack({ code: 'secret', file: '.env.local' }), '.env.local may hold secrets, so Last Word keeps no copy of it');
  assert.equal(
    plainBack({ code: 'changed-since', file: 'src/b.tsx', left: ['src/a.tsx', 'src/c.tsx'] }),
    'src/b.tsx has changed since the agent wrote it, and these files could not be put back as they were before it tried: src/a.tsx, src/c.tsx',
  );
  // A name is shown as it is, whatever it holds.
  assert.equal(plainBack({ code: 'in-the-way', file: 'src/$&.tsx' }), 'something is already at src/$&.tsx');
  assert.equal(plainBack({ code: 'some-code-added-later' }), 'Last Word was not sure it could put it back exactly');
});

test('the card of a note that was turned down says why the agent puts it back and not Last Word', () => {
  const note = { kind: 'note', undo: true, before: 'Hi', after: '', note: 'Lighter', notWritten: { code: 'changed-since', file: 'src/Card.tsx' } };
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

test('a version is checked against the code it was built from, and what is said of it says so', () => {
  assert.equal(plainTry({ code: 'changed-since', file: 'src/App.tsx' }), 'src/App.tsx has changed since this version was built');
  assert.equal(
    plainTry({ code: 'cut-short' }),
    'an earlier change of the code was cut short, and a file has changed since: Last Word writes nothing until .lastword/writing.json is deleted',
  );
  // Anything else reads as it does for a note that is put back.
  assert.equal(plainTry({ code: 'not-read-back', file: 'src/a.tsx' }), 'src/a.tsx did not read back as written');
  assert.equal(plainTry({ code: 'agent-at-work' }), 'the agent is at work in the code; try it once it has finished');
  assert.equal(plainTry({ code: 'some-code-added-later' }), 'Last Word was not sure it could put it in exactly');
});

test('the card of a note whose version was not put in to try says why, and says nothing once one is in the code', () => {
  const note = { kind: 'note', before: '', after: '', note: 'Other layouts', status: 'landed', versions: { count: 2, list: [], refused: { code: 'changed-since', file: 'src/App.tsx' } } };
  assert.equal(tryWhy(note), 'Last Word did not put it in the code: src/App.tsx has changed since this version was built.');
  // Tried, or not refused: nothing to say. A version left in the code says why in a line of its own.
  assert.equal(tryWhy({ ...note, versions: { ...note.versions, refused: undefined } }), null);
  assert.equal(tryWhy({ ...note, status: 'failed', versions: { ...note.versions, live: 1, dirty: true } }), null);
  assert.equal(tryWhy({ ...note, versions: { ...note.versions, live: 1, dirty: true } }), null);
});
