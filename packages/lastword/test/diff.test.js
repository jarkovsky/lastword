import assert from 'node:assert/strict';
import test from 'node:test';
import { wordDiff } from '../dist/client/diff.js';

/** A wording as text, with what changed in brackets and a gap as an ellipsis. */
const shown = (pieces) => pieces.map((piece) => (piece.kind === 'changed' ? `[${piece.text}]` : piece.text)).join('');

test('one changed word is marked in both wordings, and the rest of the sentence is left as it is', () => {
  const { before, after } = wordDiff('Send your invoices in seconds.', 'Send your invoices in minutes.');
  assert.equal(shown(before), 'Send your invoices in [seconds].');
  assert.equal(shown(after), 'Send your invoices in [minutes].');
});

test('words that change together are marked as one, not one by one with the spaces between them left out', () => {
  const { before, after } = wordDiff('Create stunning invoices that delight.', 'Make plain invoices fast that delight.');
  assert.equal(shown(before), '[Create stunning] invoices that delight.');
  assert.equal(shown(after), '[Make plain] invoices [fast ]that delight.');
});

test('a change that is mostly new words keeps the few that stayed, and no mark starts or ends with a space', () => {
  const { before, after } = wordDiff(
    'Effortlessly create stunning invoices that elevate your brand and delight your customers.',
    'Invoices that look good.',
  );
  assert.equal(shown(before), '[Effortlessly create stunning invoices] that [elevate your brand and delight your customers].');
  assert.equal(shown(after), '[Invoices] that [look good].');
});

test('a wording with nothing in common but spaces is marked as a whole', () => {
  const { before, after } = wordDiff('Effortlessly create stunning invoices', 'Invoices that look good');
  assert.deepEqual(before, [{ text: 'Effortlessly create stunning invoices', kind: 'changed' }]);
  assert.deepEqual(after, [{ text: 'Invoices that look good', kind: 'changed' }]);
});

test('words that were only added or only taken out are marked on one side', () => {
  const added = wordDiff('Pay in one click.', 'Pay securely in one click.');
  assert.equal(shown(added.before), 'Pay in one click.');
  assert.equal(shown(added.after), 'Pay [securely ]in one click.');
  const removed = wordDiff('Pay securely in one click.', 'Pay in one click.');
  assert.equal(shown(removed.before), 'Pay [securely ]in one click.');
  assert.equal(shown(removed.after), 'Pay in one click.');
});

test('punctuation is a word of its own, and a word with an apostrophe stays whole', () => {
  const { before, after } = wordDiff("You're all set.", "You're all set!");
  assert.equal(shown(before), "You're all set[.]");
  assert.equal(shown(after), "You're all set[!]");
  const changed = wordDiff("It's done", "It isn't done");
  assert.equal(shown(changed.before), "[It's] done");
  assert.equal(shown(changed.after), "[It isn't] done");
});

test('the same wording twice, and an empty one, are not marked', () => {
  assert.deepEqual(wordDiff('Nothing changed', 'Nothing changed'), {
    before: [{ text: 'Nothing changed', kind: 'same' }],
    after: [{ text: 'Nothing changed', kind: 'same' }],
  });
  assert.deepEqual(wordDiff('', 'New words'), { before: [], after: [{ text: 'New words', kind: 'changed' }] });
});

test('a long text keeps a few words on each side of a change and leaves out the rest of what stayed the same', () => {
  const words = (from, count) => Array.from({ length: count }, (_, k) => `w${from + k}`).join(' ');
  const was = `${words(1, 30)} old ${words(31, 30)} gone ${words(61, 30)}`;
  const now = `${words(1, 30)} new ${words(31, 30)} here ${words(61, 30)}`;
  const { before, after } = wordDiff(was, now);
  assert.equal(shown(before), `… ${words(23, 8)} [old] ${words(31, 8)} … ${words(53, 8)} [gone] ${words(61, 8)} …`);
  assert.equal(shown(after), `… ${words(23, 8)} [new] ${words(31, 8)} … ${words(53, 8)} [here] ${words(61, 8)} …`);
  assert.deepEqual(
    before.filter((piece) => piece.kind === 'gap'),
    [1, 2, 3].map(() => ({ text: '…', kind: 'gap' })),
  );
  // Short texts are shown whole however far the change is from their ends.
  const short = wordDiff(`${words(1, 12)} old`, `${words(1, 12)} new`);
  assert.equal(shown(short.before), `${words(1, 12)} [old]`);
});

test('words added in the middle of a long text keep their place between the two runs around them', () => {
  const words = (from, count) => Array.from({ length: count }, (_, k) => `w${from + k}`).join(' ');
  const { before, after } = wordDiff(`${words(1, 40)} ${words(41, 40)}`, `${words(1, 40)} added ${words(41, 40)}`);
  assert.equal(shown(before), `… ${words(33, 8)} ${words(41, 8)} …`);
  assert.equal(shown(after), `… ${words(33, 8)} [added ]${words(41, 8)} …`);
});

test('two very long texts that differ throughout are marked between what they start and end with', () => {
  const many = (word) => Array.from({ length: 400 }, (_, k) => `${word}${k}`).join(' ');
  const { before, after } = wordDiff(`Start ${many('a')} end.`, `Start ${many('b')} end.`);
  assert.equal(before[0].text, 'Start ');
  assert.equal(before[1].kind, 'changed');
  assert.equal(after[1].kind, 'changed');
  assert.equal(before.at(-1).text, ' end.');
});
