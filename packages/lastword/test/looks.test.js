import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Looks } from '../dist/client/looks.js';

const note = { id: 'a', kind: 'note', page: '/', status: 'landed', target: { parent: 'src/App.tsx:1:1' } };

/** The pictures of a page whose hub answers when the test says so. */
function page() {
  const answers = [];
  const seen = { drawn: 0 };
  const session = { page: '/', hooks: { changed: () => seen.drawn++ }, api: { look: () => new Promise((answer) => answers.push(answer)) } };
  return { looks: new Looks(session), answers, seen };
}

const told = () => new Promise((done) => setImmediate(done));

test('a picture that is wanted again while it is on its way is asked for once more when it does not come', async () => {
  const { looks, answers, seen } = page();
  assert.equal(looks.of(note), null);
  // The card is closed and opened again.
  looks.askAgain('a');
  looks.of(note);
  assert.equal(answers.length, 1);

  answers[0](null);
  await told();
  assert.equal(seen.drawn, 1, 'the card is drawn anew, which asks');
  looks.of(note);
  assert.equal(answers.length, 2);

  const look = {};
  answers[1](look);
  await told();
  assert.equal(looks.of(note), look);
});

test('a picture that did not come is not asked for again until it is wanted again', async () => {
  const { looks, answers, seen } = page();
  looks.of(note);
  answers[0](null);
  await told();
  looks.of(note);
  assert.deepEqual([answers.length, seen.drawn], [1, 0]);
  looks.askAgain('a');
  looks.of(note);
  assert.equal(answers.length, 2);
});
