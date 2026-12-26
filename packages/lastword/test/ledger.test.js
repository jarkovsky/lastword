import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { openProject } from '../dist/hub/project.js';
import { folder } from './support.js';

const MB = 1024 * 1024;
const note = (id, more = {}) => ({
  id, kind: 'note', page: '/', target: { parent: 'src/App.tsx:1:1', callers: [], tag: 'div' },
  before: '', after: '', note: 'Lighter', reach: 0, status: 'landed', createdAt: 0, updatedAt: 0, ...more,
});
/** What a run wrote that changed one large file. */
const large = (file) => ({ files: [{ file, before: 'a'.repeat(3.5 * MB), after: 'b'.repeat(3.5 * MB) }] });

test('the files of the notes touched longest ago go first when there are too many', () => {
  const root = folder('ledger');
  const { edits, ledger } = openProject(root, true);
  edits.put(note('trying', { updatedAt: 1, versions: { count: 2, list: [{ says: 'One' }], live: 1 } }));
  edits.put(note('newer', { updatedAt: 3 }));
  edits.put(note('older', { updatedAt: 2 }));
  edits.put(note('newest', { updatedAt: 4 }));
  edits.put(note('working', { updatedAt: 0, status: 'working' }));
  // A version in the code is kept whole whatever its age: it is what takes it out again.
  ledger.setVersion('trying', 1, { wrote: large('src/trying.txt'), changes: [{ file: 'src/trying.txt', from: 'a', to: 'b' }] });
  for (const id of ['newer', 'older', 'newest', 'working']) ledger.ended([id], large(`src/${id}.txt`));

  const whole = (id) => ledger.of(id).every((run) => !run.incomplete) && !ledger.version(id, 1)?.wrote.incomplete;
  assert.deepEqual(['trying', 'newer', 'older', 'newest', 'working'].filter(whole), ['trying', 'newer', 'newest', 'working']);
  // The one that went says so, and is never written from.
  assert.deepEqual(ledger.of('older'), [{ files: [], incomplete: { code: 'let-go' } }]);
  const kept = join(root, '.lastword/wrote');
  assert.ok(readdirSync(kept).reduce((sum, name) => sum + statSync(join(kept, name)).size, 0) <= 32 * MB);
});

test('what an earlier version kept with the state is still there for the agent', () => {
  const root = folder('ledger-old');
  mkdirSync(join(root, '.lastword'));
  const made = { list: [{ file: 'src/App.tsx', from: 'dark', to: 'light' }], partial: true };
  writeFileSync(join(root, '.lastword/state.json'), JSON.stringify({ edits: [note('n1')], made: { n1: made, gone: made } }));
  const { edits, ledger } = openProject(root, true);
  assert.deepEqual(ledger.madeFor('n1'), made);
  assert.equal(ledger.madeFor('gone'), undefined);
  edits.save();
  assert.equal('made' in JSON.parse(readFileSync(join(root, '.lastword/state.json'), 'utf8')), false);
  assert.deepEqual(openProject(root, true).ledger.madeFor('n1'), made);
  edits.dismiss(['n1']);
  assert.equal(existsSync(join(root, '.lastword/wrote/n1.json')), false);
});
